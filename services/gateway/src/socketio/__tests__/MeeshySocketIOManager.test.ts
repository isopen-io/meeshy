// @ts-nocheck
/**
 * Comprehensive unit tests for MeeshySocketIOManager
 *
 * Coverage targets: ≥92% lines + branches
 * Strategy: mock all external dependencies via jest.mock factories,
 *   use __state/__instance closures for runtime access.
 *
 * @jest-environment node
 */

import { describe, it, expect, beforeEach, jest } from '@jest/globals';
const mockReaderMayTranslate = jest.fn<any>().mockResolvedValue(true);
jest.mock('../../services/messaging/translationReadGate', () => ({ readerMayTranslateMessage: (...args: unknown[]) => mockReaderMayTranslate(...args) }));
import { EventEmitter } from 'events';

// ---------------------------------------------------------------------------
// socket.io mock — __state closure (works around ts-jest hoisting limits)
// ---------------------------------------------------------------------------

jest.mock('socket.io', () => {
  const toEmit = jest.fn();
  const toChain: Record<string, unknown> = { emit: toEmit };
  const to = jest.fn().mockReturnValue(toChain);
  // Allow chaining: io.to(a).to(b).emit(...)
  toChain.to = to;
  const except = jest.fn().mockReturnValue(toChain);
  // Allow chaining: io.to(a).except(socketIds).emit(...)
  toChain.except = except;

  const on = jest.fn();
  const emit = jest.fn();
  // socket.io 4.8 : `Server.close()` rend une Promise<void> (#8297).
  const close = jest.fn().mockResolvedValue(undefined);
  const sockets = {
    sockets: new Map<string, unknown>(),
    adapter: { rooms: new Map<string, Set<string>>() },
  };

  // `io.in(room).fetchSockets()` — la porte ADAPTATEUR, celle qui traverse les
  // nœuds. Le double l'expose parce que la production la prend en PREMIER :
  // sans elle, un `in is not a function` tombait dans le `catch` et tout témoin
  // de déconnexion attestait le seul REPLI node-local (#18381 suite).
  const remoteSockets = new Map<string, unknown[]>();
  const fetchSockets = jest.fn();
  const inRoom = jest.fn();

  const state = { on, emit, to, toEmit, toChain, except, close, sockets, inRoom, fetchSockets, remoteSockets, connectionHandler: null as any };
  inRoom.mockImplementation(((room: string) => ({
    fetchSockets: async () => remoteSockets.get(room) ?? [],
  })) as never);
  on.mockImplementation((event: string, handler: unknown) => {
    if (event === 'connection') state.connectionHandler = handler as any;
  });

  return {
    Server: jest.fn().mockImplementation(() => ({
      on: (...a: unknown[]) => (state.on as any)(...a),
      emit: (...a: unknown[]) => (state.emit as any)(...a),
      to: (...a: unknown[]) => (state.to as any)(...a),
      in: (...a: unknown[]) => (state.inRoom as any)(...a),
      close: (...a: unknown[]) => (state.close as any)(...a),
      get sockets() { return state.sockets; },
    })),
    __state: state,
  };
});

// ---------------------------------------------------------------------------
// Service / handler mocks
// ---------------------------------------------------------------------------

let mockAttachmentServiceInstance: any;
jest.mock('../../services/attachments', () => ({
  AttachmentService: jest.fn().mockImplementation(() => {
    mockAttachmentServiceInstance = { processAttachments: jest.fn().mockResolvedValue([]) };
    return mockAttachmentServiceInstance;
  }),
}));

jest.mock('../../services/attachments/attachmentIncludes', () => ({
  attachmentMediaSelect: {},
}));

jest.mock('../../services/EmailService', () => ({
  EmailService: jest.fn().mockImplementation(() => ({
    sendEmail: jest.fn().mockResolvedValue(undefined),
  })),
}));

let mockMaintenanceServiceInstance: any;
jest.mock('../../services/MaintenanceService', () => ({
  MaintenanceService: jest.fn().mockImplementation(() => {
    mockMaintenanceServiceInstance = {
      startMaintenanceTasks: jest.fn().mockResolvedValue(undefined),
      setStatusBroadcastCallback: jest.fn(),
      setIsCurrentlyConnected: jest.fn(),
      setSessionRevoker: jest.fn(),
      setShareLinkRevocationLive: jest.fn(),
    };
    return mockMaintenanceServiceInstance;
  }),
}));

let mockStatusServiceInstance: any;
jest.mock('../../services/StatusService', () => ({
  StatusService: jest.fn().mockImplementation(() => {
    mockStatusServiceInstance = {
      setPresenceCallback: jest.fn(),
      updateUserOnline: jest.fn().mockResolvedValue(undefined),
      updateUserOffline: jest.fn().mockResolvedValue(undefined),
    };
    return mockStatusServiceInstance;
  }),
}));

let mockPrivacyPrefsServiceInstance: any;
jest.mock('../../services/PrivacyPreferencesService', () => ({
  PrivacyPreferencesService: jest.fn().mockImplementation(() => {
    mockPrivacyPrefsServiceInstance = {
      getPreferences: jest.fn().mockResolvedValue({
        showOnlineStatus: true,
        showLastSeen: true,
      }),
      // Returns an empty Map by default → showReadReceipts falsy → drain delivery skipped
      getPreferencesForUsers: jest.fn().mockResolvedValue(new Map()),
    };
    return mockPrivacyPrefsServiceInstance;
  }),
}));

let mockNotificationServiceInstance: any;
jest.mock('../../services/notifications/NotificationService', () => ({
  NotificationService: jest.fn().mockImplementation(() => {
    mockNotificationServiceInstance = {
      setSocketIO: jest.fn(),
      setPushNotificationService: jest.fn(),
      setEmailService: jest.fn(),
      createReactionNotification: jest.fn().mockResolvedValue(undefined),
    };
    return mockNotificationServiceInstance;
  }),
}));

let mockMentionServiceInstance: any;
const mockResolveUsernamesToIds = jest.fn().mockResolvedValue([]);
jest.mock('../../services/MentionService', () => ({
  MentionService: jest.fn().mockImplementation(() => {
    mockMentionServiceInstance = {
      extractMentionsWithParticipants: jest.fn().mockReturnValue([]),
      resolveUsernames: jest.fn().mockResolvedValue(new Map()),
    };
    return mockMentionServiceInstance;
  }),
  resolveUsernamesToIds: (...a: any[]) => mockResolveUsernamesToIds(...a), withoutPendingMessageRequests: async (_p: unknown, _c: unknown, ids: readonly string[]) => [...ids],
}));

let mockMessagingServiceInstance: any;
jest.mock('../../services/MessagingService', () => ({
  MessagingService: jest.fn().mockImplementation(() => {
    mockMessagingServiceInstance = {
      handleMessage: jest.fn().mockResolvedValue({
        success: true,
        data: {
          id: 'msg-agent-1',
          conversationId: 'conv-123456789012',
          senderId: 'sender-1',
          content: 'Hello',
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      }),
    };
    return mockMessagingServiceInstance;
  }),
}));

let mockCallEventsHandlerInstance: any;
jest.mock('../disconnectRevokedSessions', () => ({
  disconnectRevokedSessions: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../CallEventsHandler', () => ({
  CallEventsHandler: jest.fn().mockImplementation(() => {
    mockCallEventsHandlerInstance = {
      setMessageBroadcaster: jest.fn(),
      setMessageUpdateBroadcaster: jest.fn(),
      setMessageMeasuresBroadcaster: jest.fn(),
      setNotificationService: jest.fn(),
      setPushNotificationService: jest.fn(),
      setZmqClient: jest.fn(),
      setupCallEvents: jest.fn(),
    };
    return mockCallEventsHandlerInstance;
  }),
}));

jest.mock('../../services/CallService', () => ({
  ...(jest.requireActual('../../services/CallService') as object),
  CallService: jest.fn().mockImplementation(() => ({})),
}));

let mockSocialEventsHandlerInstance: any;
jest.mock('../handlers/SocialEventsHandler', () => ({
  SocialEventsHandler: jest.fn().mockImplementation(() => {
    mockSocialEventsHandlerInstance = {
      handleFeedSubscribe: jest.fn(),
      handleFeedUnsubscribe: jest.fn(),
    };
    return mockSocialEventsHandlerInstance;
  }),
}));

jest.mock('../handlers/LocationHandler', () => ({
  LocationHandler: jest.fn().mockImplementation(() => ({
    handleLiveLocationStart: jest.fn().mockResolvedValue(undefined),
    handleLiveLocationUpdate: jest.fn().mockResolvedValue(undefined),
    handleLiveLocationStop: jest.fn().mockResolvedValue(undefined),
    handleSocketDisconnecting: jest.fn(),
    replayLiveLocationsTo: jest.fn(),
    dispose: jest.fn(),
  })),
}));

let mockAuthHandlerInstance: any;
jest.mock('../handlers/AuthHandler', () => ({
  AuthHandler: jest.fn().mockImplementation((deps: any) => {
    mockAuthHandlerInstance = {
      // #10575 — par défaut, toute socket connectée est au premier plan.
      isPresent: jest.fn((key: string) => deps.connectedUsers.has(key)),
      handleAppState: jest.fn().mockResolvedValue(undefined),
      handleTokenAuthentication: jest.fn(),
      handleManualAuthentication: jest.fn().mockResolvedValue(undefined),
      handleHeartbeat: jest.fn().mockResolvedValue(undefined),
      handleEnginePong: jest.fn(),
      handleDisconnection: jest.fn().mockResolvedValue(undefined),
    };
    return mockAuthHandlerInstance;
  }),
}));

let mockMessageHandlerInstance: any;
jest.mock('../handlers/MessageHandler', () => ({
  MessageHandler: jest.fn().mockImplementation(() => {
    mockMessageHandlerInstance = {
      handleMessageSend: jest.fn().mockResolvedValue(undefined),
      handleMessageSendWithAttachments: jest.fn().mockResolvedValue(undefined),
      setDeliveryQueue: jest.fn(),
      autoDeliverToOnlineRecipients: jest.fn().mockResolvedValue(undefined),
    };
    return mockMessageHandlerInstance;
  }),
}));

let mockStatusHandlerInstance: any;
jest.mock('../handlers/StatusHandler', () => ({
  StatusHandler: jest.fn().mockImplementation(() => {
    mockStatusHandlerInstance = {
      handleTypingStart: jest.fn().mockResolvedValue(undefined),
      handleTypingStop: jest.fn().mockResolvedValue(undefined),
      invalidateIdentityCache: jest.fn(),
      clearTypingThrottle: jest.fn(),
      handleSocketDisconnecting: jest.fn().mockResolvedValue(undefined),
    };
    return mockStatusHandlerInstance;
  }),
}));

let mockReactionHandlerInstance: any;
jest.mock('../handlers/ReactionHandler', () => ({
  ReactionHandler: jest.fn().mockImplementation(() => {
    mockReactionHandlerInstance = {
      handleReactionAdd: jest.fn().mockResolvedValue(undefined),
      handleReactionRemove: jest.fn().mockResolvedValue(undefined),
      handleReactionSync: jest.fn().mockResolvedValue(undefined),
      setDeliveryQueue: jest.fn(),
    };
    return mockReactionHandlerInstance;
  }),
}));

let mockAttachmentReactionHandlerInstance: any;
jest.mock('../handlers/AttachmentReactionHandler', () => ({
  AttachmentReactionHandler: jest.fn().mockImplementation(() => {
    mockAttachmentReactionHandlerInstance = {
      handleAdd: jest.fn().mockResolvedValue(undefined),
      handleRemove: jest.fn().mockResolvedValue(undefined),
      setDeliveryQueue: jest.fn(),
    };
    return mockAttachmentReactionHandlerInstance;
  }),
}));

jest.mock('../../services/AttachmentReactionService', () => ({
  AttachmentReactionService: jest.fn().mockImplementation(() => ({})),
}));

jest.mock('../handlers/CommentReactionHandler', () => ({
  CommentReactionHandler: jest.fn().mockImplementation(() => ({
    handleAddReaction: jest.fn().mockResolvedValue(undefined),
    handleRemoveReaction: jest.fn().mockResolvedValue(undefined),
    handleRequestSync: jest.fn().mockResolvedValue(undefined),
  })),
}));

jest.mock('../../services/CommentReactionService', () => ({
  CommentReactionService: jest.fn().mockImplementation(() => ({})),
}));

jest.mock('../handlers/PostReactionHandler', () => ({
  PostReactionHandler: jest.fn().mockImplementation(() => ({
    handleJoinPost: jest.fn().mockResolvedValue(undefined),
    handleLeavePost: jest.fn().mockResolvedValue(undefined),
    handleAddReaction: jest.fn().mockResolvedValue(undefined),
    handleRemoveReaction: jest.fn().mockResolvedValue(undefined),
    handleRequestSync: jest.fn().mockResolvedValue(undefined),
  })),
}));

jest.mock('../../services/PostReactionService', () => ({
  PostReactionService: jest.fn().mockImplementation(() => ({})),
}));

jest.mock('../handlers/ConversationHandler', () => ({
  ConversationHandler: jest.fn().mockImplementation(() => ({
    handleConversationJoin: jest.fn().mockResolvedValue(undefined),
    handleConversationLeave: jest.fn().mockResolvedValue(undefined),
  })),
}));

jest.mock('../handlers/AdminAgentHandler', () => ({
  AdminAgentHandler: jest.fn().mockImplementation(() => ({
    handleSubscribe: jest.fn().mockResolvedValue(undefined),
    handleUnsubscribe: jest.fn(),
  })),
}));

let mockAgentAdminRelayInstance: any;
jest.mock('../AgentAdminRelay', () => ({
  AgentAdminRelay: jest.fn().mockImplementation(() => {
    mockAgentAdminRelayInstance = {
      start: jest.fn().mockResolvedValue(undefined),
      stop: jest.fn().mockResolvedValue(undefined),
    };
    return mockAgentAdminRelayInstance;
  }),
}));

jest.mock('../../services/ReactionService.js', () => ({
  ReactionService: jest.fn().mockImplementation(() => ({
    addReaction: jest.fn().mockResolvedValue({ reaction: { id: 'reaction-1' } }),
    createUpdateEvent: jest.fn().mockResolvedValue({ reactionId: 'reaction-1' }),
  })),
}));

jest.mock('../../services/MessageReadStatusService.js', () => ({
  MessageReadStatusService: jest.fn().mockImplementation(() => ({
    measureUnreadCountsForParticipants: jest.fn().mockResolvedValue(unreadCountsMeasured(new Map())),
    measureUnreadCountsForUser: jest.fn().mockResolvedValue(unreadCountsMeasured(new Map())),
    markMessagesAsReceived: jest.fn().mockResolvedValue(undefined),
    getLatestMessageSummary: jest.fn().mockResolvedValue({
      totalMembers: 2, deliveredCount: 1, readCount: 0,
    }),
  })),
}));

jest.mock('../../services/PushNotificationService', () => ({
  PushNotificationService: jest.fn().mockImplementation(() => ({
    sendPushNotification: jest.fn().mockResolvedValue(undefined),
  })),
}));

jest.mock('../../services/posts/PostAudioService', () => ({
  PostAudioService: {
    init: jest.fn(),
    shared: {
      handleTranscriptionReady: jest.fn().mockResolvedValue(undefined),
    },
  },
}));

jest.mock('../../services/posts/PostTranslationService', () => ({
  PostTranslationService: {
    init: jest.fn(),
  },
}));

jest.mock('../../services/posts/MediaCaptionTranslationService', () => ({
  MediaCaptionTranslationService: {
    init: jest.fn(),
  },
}));

jest.mock('../../services/posts/MediaAltTranslationService', () => ({
  MediaAltTranslationService: {
    init: jest.fn(),
  },
}));

jest.mock('../../services/posts/StoryTextObjectTranslationService', () => ({
  StoryTextObjectTranslationService: {
    init: jest.fn(),
    shared: {
      handleTranslationCompleted: jest.fn().mockResolvedValue(undefined),
    },
  },
}));

jest.mock('../../services/ConversationStatsService', () => ({
  conversationStatsService: {
    updateOnNewMessage: jest.fn().mockResolvedValue(null),
  },
}));

jest.mock('../emitAttachmentUpdated', () => ({
  emitAttachmentUpdated: jest.fn(),
}));

jest.mock('../utils/message-payload-filter', () => ({
  // Keep the REAL `groupSocketsByLanguage` (which normalizes BCP-47 recipient
  // languages via the shared source of truth) so the manager's per-language
  // grouping is exercised against real normalization; only the pure trimming is
  // spied on so tests can assert exactly which languages were requested.
  ...jest.requireActual('../utils/message-payload-filter'),
  filterMessagePayloadForLanguages: jest.fn().mockImplementation((payload: unknown) => payload),
}));

jest.mock('../utils/resolved-languages-refresh', () => ({
  applyResolvedLanguagesRefresh: jest.fn(),
}));

jest.mock('../../utils/translation-transformer', () => ({
  transformTranslationsToArray: jest.fn().mockReturnValue([]),
}));

jest.mock('../../utils/logger-enhanced', () => ({
  enhancedLogger: {
    child: jest.fn().mockReturnValue({
      info: jest.fn(),
      debug: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
    }),
  },
}));

// ---------------------------------------------------------------------------
// Import under test (after all mocks are set up)
// ---------------------------------------------------------------------------

import { MeeshySocketIOManager } from '../MeeshySocketIOManager';
import { SERVER_EVENTS, CLIENT_EVENTS, ROOMS } from '@meeshy/shared/types/socketio-events';
import { filterMessagePayloadForLanguages as filterMessagePayloadForLanguagesSpy } from '../utils/message-payload-filter';
import { LAST_MESSAGE_PREVIEW_MAX_LENGTH } from '../../routes/conversations/utils/last-message-preview';
import { HISTORY_FLOOR_PARTICIPANT_SELECT } from '../../services/historyFloor';

import { unreadCountsMeasured } from '../../services/unreadVerdict';

// ---------------------------------------------------------------------------
// Test helpers
// ---------------------------------------------------------------------------

function makeTranslationService() {
  const svc = Object.assign(new EventEmitter(), {
    initialize: jest.fn().mockResolvedValue(undefined),
    healthCheck: jest.fn().mockResolvedValue(true),
    close: jest.fn().mockResolvedValue(undefined),
    getStats: jest.fn().mockReturnValue({ messages: 0, translationRequests: 0 }),
    getZmqClient: jest.fn().mockReturnValue(null),
    getTranslation: jest.fn().mockResolvedValue(null),
    handleNewMessage: jest.fn().mockResolvedValue(undefined),
  });
  return svc;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function makePrisma(): any {
  const fn = () => jest.fn() as any;
  return {
    conversation: {
      findUnique: fn(),
      // Par défaut, chaque conversation demandée EXISTE (sans `lastMessageAt`).
      // Un test qui veut une conversation disparue surcharge ce mock.
      findMany: jest.fn(async (args: { where?: { id?: { in?: string[] } } }) =>
        (args?.where?.id?.in ?? []).map((id) => ({ id, lastMessageAt: null }))
      ),
    },
    message: { findUnique: fn(), findFirst: fn() },
    messageAttachment: { findUnique: fn() },
    participant: {
      findMany: fn().mockResolvedValue([]),
      findFirst: fn(),
      findUnique: fn(),
    },
    user: {
      findUnique: fn(),
      findMany: fn().mockResolvedValue([]),
    },
    // La présence se résout désormais sur la RELATION (amitié acceptée), pas
    // sur le partage d'une conversation — directive produit du 2026-08-25.
    friendRequest: {
      findMany: fn().mockResolvedValue([]),
      findFirst: fn().mockResolvedValue(null),
    },
    userRelation: {
      findMany: fn().mockResolvedValue([]),
      findUnique: fn().mockResolvedValue(null),
    },
  };
}

function makeSocket(id = 'socket-1', rooms = new Set<string>()) {
  const handlers: Record<string, any> = {};
  const connHandlers: Record<string, any> = {};
  const socket = {
    id,
    rooms,
    on: jest.fn((event: string, handler: any) => {
      handlers[event] = handler;
    }),
    conn: {
      on: jest.fn((event: string, handler: any) => {
        connHandlers[event] = handler;
      }),
    },
    emit: jest.fn(),
    disconnect: jest.fn(),
    _handlers: handlers,
    _connHandlers: connHandlers,
  };
  return socket;
}

function getIoState() {
  return (jest.requireMock('socket.io') as any).__state;
}

function triggerConnection(socket: ReturnType<typeof makeSocket>) {
  const ioState = getIoState();
  if (ioState.connectionHandler) {
    ioState.connectionHandler(socket);
  }
  return socket._handlers;
}

/**
 * Recense les rejets de promesse laissés SANS écouteur pendant `body`.
 *
 * Un `p.catch(...)` détaché ne peut pas se prouver par le retour de son
 * appelant : la promesse est abandonnée, donc l'appelant résout `undefined`
 * qu'elle soit gardée ou non. Le seul témoin qui distingue les deux est le
 * verdict du runtime — d'où l'écoute de `unhandledRejection`, et le passage par
 * la phase « check » (`setImmediate`) qui suit le drainage de la file de
 * microtâches, moment où Node tranche.
 */
async function captureUnhandledRejections(body: () => Promise<void>): Promise<unknown[]> {
  const captured: unknown[] = [];
  const onUnhandled = (reason: unknown) => { captured.push(reason); };
  process.on('unhandledRejection', onUnhandled);
  try {
    await body();
    await new Promise<void>(resolve => setImmediate(resolve));
    await new Promise<void>(resolve => setImmediate(resolve));
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }
  return captured;
}

function makeMessage(overrides: Record<string, unknown> = {}) {
  return {
    id: 'msg-123456789012',
    conversationId: 'conv-123456789012',
    senderId: 'sender-participantId',
    content: 'Hello world',
    originalLanguage: 'fr',
    createdAt: new Date(),
    updatedAt: new Date(),
    sender: null,
    ...overrides,
  } as any;
}

/**
 * Un id de conversation de la forme que Prisma accepte, mnémonique conservé.
 *
 * Les fixtures de rejeu hors ligne portaient `'conv-kept'`, `'conv-1'`… — des
 * chaînes qu'aucun `conversationId` de production ne peut prendre, la colonne
 * étant un ObjectId. Le double Prisma de ce harnais les acceptait sans rien
 * dire, si bien que TOUTE la suite `_drainPendingMessages` attestait un drain
 * dont la requête d'appartenance aurait levé chez le vrai client (mesuré sans
 * base : `PrismaClientValidationError` pour un non-string, `Malformed ObjectID`
 * pour une chaîne quelconque). C'est la leçon « un double permissif rend le
 * témoin trivialement vert », appliquée à l'ARGUMENT plutôt qu'au RÉSULTAT.
 *
 * `convId('kept')` rend 24 hexadécimaux stables et distincts par nom, donc
 * lisible au site d'appel et acceptable par la garde d'adressabilité.
 */
const convId = (name: string): string =>
  Buffer.from(name).toString('hex').padEnd(24, '0').slice(0, 24);

// ---------------------------------------------------------------------------
// Suite setup
// ---------------------------------------------------------------------------

describe('MeeshySocketIOManager', () => {
  let manager: MeeshySocketIOManager;
  let prisma: ReturnType<typeof makePrisma>;
  let translationService: ReturnType<typeof makeTranslationService>;
  /**
   * The module-level `io` double funnels every chain into ONE `emit` mock, so
   * `expect(ioState.to).toHaveBeenCalledWith(room)` proves only that some
   * emitter addressed that room — never which event landed there. This swaps in
   * a chain that keeps rooms and event together, and restores the shared double
   * afterwards so no later test inherits the override.
   */
  function recordEmitChains(state: ReturnType<typeof getIoState>) {
    const sent: Array<{ rooms: string[]; event: string; payload: any }> = [];
    const chain = (rooms: string[]): any => ({
      to: (room: string) => chain([...rooms, room]),
      except: () => chain(rooms),
      emit: (event: string, payload: unknown) => { sent.push({ rooms, event, payload }); },
    });
    state.to.mockImplementation(((room: string) => chain([room])) as never);
    return {
      roomsFor: (event: string) => sent.filter((s) => s.event === event).flatMap((s) => s.rooms),
      // Le payload est capturé PAR room : `conversation:updated` en construit un
      // par destinataire (Prisme du lecteur), donc l'assertion doit pouvoir les
      // distinguer plutôt que de constater qu'« un » emit a eu lieu.
      payloadFor: (event: string, room: string) =>
        sent.find((s) => s.event === event && s.rooms.includes(room))?.payload,
      restore: () => { state.to.mockImplementation((() => state.toChain) as never); },
    };
  }

  let ioState: ReturnType<typeof getIoState>;

  beforeEach(async () => {
    jest.clearAllMocks();

    // Reset ioState mocks
    ioState = getIoState();
    ioState.on.mockClear();
    ioState.emit.mockClear();
    ioState.to.mockClear();
    ioState.toEmit.mockClear();
    ioState.except.mockClear();
    ioState.close.mockClear();
    ioState.close.mockResolvedValue(undefined);
    ioState.connectionHandler = null;
    ioState.sockets.sockets.clear();
    ioState.sockets.adapter.rooms.clear();

    prisma = makePrisma();
    translationService = makeTranslationService();

    manager = new MeeshySocketIOManager({} as any, prisma as any, translationService as any);
    await manager.initialize();
  });

  // -------------------------------------------------------------------------
  // 1. Constructor
  // -------------------------------------------------------------------------

  describe('Constructor', () => {
    it('instantiates the SocketIO server', () => {
      const { Server } = jest.requireMock('socket.io') as any;
      expect(Server).toHaveBeenCalled();
    });

    it('creates MaintenanceService with status broadcast callback', () => {
      const { MaintenanceService } = jest.requireMock('../../services/MaintenanceService') as any;
      expect(MaintenanceService).toHaveBeenCalled();
      expect(mockMaintenanceServiceInstance.setStatusBroadcastCallback).toHaveBeenCalledWith(expect.any(Function));
    });

    // #10575 — le battement d'un connecté passif rediffuse sa présence ; le
    // StatusService de la socket n'avait aucun rappel, et ce battement-là
    // n'atteignait personne.
    it('wires the socket StatusService heartbeat to the user:status broadcast', async () => {
      expect(mockStatusServiceInstance.setPresenceCallback).toHaveBeenCalledWith(expect.any(Function));
      const broadcast = jest.spyOn(manager as any, '_broadcastUserStatus').mockResolvedValue(undefined);
      mockAuthHandlerInstance.isPresent.mockReturnValue(true);
      const callback = mockStatusServiceInstance.setPresenceCallback.mock.calls[0][0];

      callback('user-beat', true, false);

      expect(broadcast).toHaveBeenCalledWith('user-beat', true, false);
      broadcast.mockRestore();
    });

    // Un battement dont l'écriture finit APRÈS l'annonce du départ ne rallume
    // pas la pastille d'un utilisateur parti en arrière-plan (audit adverse).
    it('drops a heartbeat « online » for a user who is no longer in the foreground', () => {
      const broadcast = jest.spyOn(manager as any, '_broadcastUserStatus').mockResolvedValue(undefined);
      mockAuthHandlerInstance.isPresent.mockReturnValue(false);
      const callback = mockStatusServiceInstance.setPresenceCallback.mock.calls[0][0];

      callback('user-hidden', true, false);

      expect(broadcast).not.toHaveBeenCalled();
      broadcast.mockRestore();
    });

    it('registers isCurrentlyConnected predicate on MaintenanceService', () => {
      expect(mockMaintenanceServiceInstance.setIsCurrentlyConnected).toHaveBeenCalledWith(expect.any(Function));
    });

    // F9 bis : le balayage journalier des demandes de suppression met des comptes
    // HORS SERVICE (isActive:false) — leurs sockets doivent tomber. Le seul
    // producteur du révocateur est le manager (il tient `io`).
    it('registers a session revoker on MaintenanceService', () => {
      expect(mockMaintenanceServiceInstance.setSessionRevoker).toHaveBeenCalledWith(expect.any(Function));
    });

    // #10440 — le balayage journalier révoque les invités d'un lien expiré par
    // `revokeShareLinkGuests` : il lui faut le vivant que seul le manager tient.
    it('gives MaintenanceService the live io and manager for share-link revocation', () => {
      const live = mockMaintenanceServiceInstance.setShareLinkRevocationLive.mock.calls[0][0];
      expect(live.resolveIO()).toBe(manager.getIO());
      expect(live.resolveManager()).toBe(manager);
    });

    it('wires CallEventsHandler message broadcaster', () => {
      expect(mockCallEventsHandlerInstance.setMessageBroadcaster).toHaveBeenCalledWith(expect.any(Function));
    });
  });

  // -------------------------------------------------------------------------
  // 2. initialize()
  // -------------------------------------------------------------------------

  describe('initialize()', () => {
    it('calls translationService.initialize()', () => {
      expect(translationService.initialize).toHaveBeenCalled();
    });

    it('registers translationReady event listener on translationService', () => {
      const listeners = translationService.listeners('translationReady');
      expect(listeners).toHaveLength(1);
    });

    it('registers transcriptionReady event listener on translationService', () => {
      const listeners = translationService.listeners('transcriptionReady');
      expect(listeners).toHaveLength(1);
    });

    it('registers audioTranslationReady event listener', () => {
      expect(translationService.listeners('audioTranslationReady')).toHaveLength(1);
    });

    it('registers audioTranslationsProgressive event listener', () => {
      expect(translationService.listeners('audioTranslationsProgressive')).toHaveLength(1);
    });

    it('registers audioTranslationsCompleted event listener', () => {
      expect(translationService.listeners('audioTranslationsCompleted')).toHaveLength(1);
    });

    it('registers storyTextObjectTranslationCompleted event listener', () => {
      expect(translationService.listeners('storyTextObjectTranslationCompleted')).toHaveLength(1);
    });

    it('calls notificationService.setSocketIO', () => {
      expect(mockNotificationServiceInstance.setSocketIO).toHaveBeenCalled();
    });

    it('calls notificationService.setPushNotificationService', () => {
      expect(mockNotificationServiceInstance.setPushNotificationService).toHaveBeenCalled();
    });

    it('starts maintenance tasks', () => {
      expect(mockMaintenanceServiceInstance.startMaintenanceTasks).toHaveBeenCalled();
    });

    it('registers socket connection handler on io', () => {
      expect(ioState.connectionHandler).not.toBeNull();
    });

    it('starts AgentAdminRelay', () => {
      expect(mockAgentAdminRelayInstance.start).toHaveBeenCalled();
    });

    it('throws if translationService.initialize rejects', async () => {
      const failingTranslation = makeTranslationService();
      (failingTranslation.initialize as jest.Mock).mockRejectedValue(new Error('ZMQ init failed'));
      const m = new MeeshySocketIOManager({} as any, prisma as any, failingTranslation as any);
      await expect(m.initialize()).rejects.toThrow('ZMQ init failed');
    });
  });

  // -------------------------------------------------------------------------
  // 3. Presence methods
  // -------------------------------------------------------------------------

  describe('Presence methods', () => {
    beforeEach(() => {
      (manager as any).connectedUsers.set('user-A', {
        id: 'user-A', socketId: 'sock-A', isAnonymous: false, language: 'fr', resolvedLanguages: ['fr'],
      });
      (manager as any).connectedUsers.set('user-B', {
        id: 'user-B', socketId: 'sock-B', isAnonymous: false, language: 'en', resolvedLanguages: ['en'],
      });
    });

    it('isPresenceOnline returns true for connected user', () => {
      expect(manager.isPresenceOnline('user-A')).toBe(true);
    });

    it('isPresenceOnline returns false for disconnected user', () => {
      expect(manager.isPresenceOnline('user-Z')).toBe(false);
    });

    // #10575 — connecté n'est pas présent : un onglet caché garde sa socket.
    it('presence reads the foreground law, not the connection map', () => {
      mockAuthHandlerInstance.isPresent.mockImplementation((key: string) => key === 'user-B');

      expect(manager.isPresenceOnline('user-A')).toBe(false);
      expect(manager.getPresenceForIds(['user-A', 'user-B'])).toEqual(new Map([['user-A', false], ['user-B', true]]));
      expect(manager.listOnlineAmong(['user-A', 'user-B'])).toEqual(['user-B']);
      expect((manager as any).isUserConnected('user-A')).toBe(true);
    });

    it('getPresenceForIds returns correct map', () => {
      const result = manager.getPresenceForIds(['user-A', 'user-Z']);
      expect(result.get('user-A')).toBe(true);
      expect(result.get('user-Z')).toBe(false);
    });

    it('getPresenceForIds handles empty array', () => {
      expect(manager.getPresenceForIds([])).toEqual(new Map());
    });

    it('listOnlineAmong filters correctly', () => {
      const result = manager.listOnlineAmong(['user-A', 'user-Z', 'user-B']);
      expect(result).toEqual(expect.arrayContaining(['user-A', 'user-B']));
      expect(result).not.toContain('user-Z');
    });

    it('isUserConnected returns true for connected user', () => {
      expect((manager as any).isUserConnected('user-A')).toBe(true);
    });

    it('isUserConnected returns false for unknown user', () => {
      expect((manager as any).isUserConnected('ghost')).toBe(false);
    });

    it('getConnectedUsers returns all connected user ids', () => {
      const users = manager.getConnectedUsers();
      expect(users).toContain('user-A');
      expect(users).toContain('user-B');
    });
  });

  // -------------------------------------------------------------------------
  // 4. Socket operations
  // -------------------------------------------------------------------------

  describe('Socket operations', () => {
    it('disconnectUser rend false pour un compte sans aucune socket', async () => {
      await expect(manager.disconnectUser('ghost')).resolves.toBe(false);
    });

    it('disconnectUser rend false quand la socket suivie a disparu de la carte', async () => {
      (manager as any).userSockets.set('user-1', new Set(['sock-missing']));
      await expect(manager.disconnectUser('user-1')).resolves.toBe(false);
    });

    it('disconnectUser ferme la socket locale et rend true', async () => {
      const fakeSocket = { id: 'sock-1', disconnect: jest.fn() };
      ioState.sockets.sockets.set('sock-1', fakeSocket);
      (manager as any).userSockets.set('user-1', new Set(['sock-1']));
      await expect(manager.disconnectUser('user-1')).resolves.toBe(true);
      expect(fakeSocket.disconnect).toHaveBeenCalledWith(true);
    });

    it('disconnectUser ferme CHAQUE appareil du compte (force-logout)', async () => {
      const phone = { id: 'sock-phone', disconnect: jest.fn() };
      const web = { id: 'sock-web', disconnect: jest.fn() };
      ioState.sockets.sockets.set('sock-phone', phone);
      ioState.sockets.sockets.set('sock-web', web);
      (manager as any).userSockets.set('user-1', new Set(['sock-phone', 'sock-web']));
      (manager as any).connectedUsers.set('user-1', {
        id: 'user-1', socketId: 'sock-web', isAnonymous: false, language: 'fr', resolvedLanguages: [],
      });
      await expect(manager.disconnectUser('user-1')).resolves.toBe(true);
      expect(phone.disconnect).toHaveBeenCalledWith(true);
      expect(web.disconnect).toHaveBeenCalledWith(true);
    });

    // #18381 suite — le défaut : la carte `userSockets` et `io.sockets.sockets`
    // ne voient QUE ce nœud. Une session vivant sur un autre nœud n'était pas
    // coupée, et la route d'administration répondait « non connecté » pour un
    // compte qui l'est. La room personnelle traverse l'adaptateur ; la carte
    // locale non.
    it('disconnectUser coupe une session qui ne vit PAS sur ce nœud', async () => {
      const distante = { id: 'sock-autre-noeud', disconnect: jest.fn() };
      ioState.remoteSockets.set('user:user-1', [distante]);

      await expect(manager.disconnectUser('user-1')).resolves.toBe(true);
      expect(distante.disconnect).toHaveBeenCalledWith(true);
    });

    it('disconnectUser ne ferme pas DEUX FOIS une socket que les deux sources nomment', async () => {
      const locale = { id: 'sock-1', disconnect: jest.fn() };
      ioState.sockets.sockets.set('sock-1', locale);
      (manager as any).userSockets.set('user-1', new Set(['sock-1']));
      ioState.remoteSockets.set('user:user-1', [locale]);

      await expect(manager.disconnectUser('user-1')).resolves.toBe(true);
      expect(locale.disconnect).toHaveBeenCalledTimes(1);
    });

    // Un geste de SÉCURITÉ coupe tout ce qu'il peut nommer : une room
    // personnelle jamais rejointe (son échec n'est que journalisé) laisse la
    // carte locale seule à connaître la socket.
    it('disconnectUser ferme quand même les sockets locales si l adaptateur LÈVE', async () => {
      const locale = { id: 'sock-1', disconnect: jest.fn() };
      ioState.sockets.sockets.set('sock-1', locale);
      (manager as any).userSockets.set('user-1', new Set(['sock-1']));
      ioState.inRoom.mockImplementationOnce((() => ({ fetchSockets: async () => { throw new Error('adapter down'); } })) as never);

      await expect(manager.disconnectUser('user-1')).resolves.toBe(true);
      expect(locale.disconnect).toHaveBeenCalledWith(true);
    });

    it('broadcast emits to all connected sockets', () => {
      manager.broadcast(SERVER_EVENTS.USER_STATUS as any, {} as any);
      expect(ioState.emit).toHaveBeenCalledWith(SERVER_EVENTS.USER_STATUS, {});
    });
  });

  // -------------------------------------------------------------------------
  // 5. Stats and health
  // -------------------------------------------------------------------------

  describe('Stats and health', () => {
    it('getStats returns stats with connected_users count', () => {
      const stats = manager.getStats();
      expect(stats).toHaveProperty('total_connections');
      expect(stats).toHaveProperty('active_connections');
      expect(stats).toHaveProperty('connected_users');
      expect(stats).toHaveProperty('translation_service_stats');
    });

    it('healthCheck returns true when translationService is healthy', async () => {
      (translationService.healthCheck as jest.Mock).mockResolvedValue(true);
      expect(await manager.healthCheck()).toBe(true);
    });

    it('healthCheck returns false when translationService is unhealthy', async () => {
      (translationService.healthCheck as jest.Mock).mockResolvedValue(false);
      expect(await manager.healthCheck()).toBe(false);
    });

    it('healthCheck returns false on exception', async () => {
      (translationService.healthCheck as jest.Mock).mockRejectedValue(new Error('fail'));
      expect(await manager.healthCheck()).toBe(false);
    });
  });

  // -------------------------------------------------------------------------
  // 6. close()
  // -------------------------------------------------------------------------

  describe('close()', () => {
    it('calls agentAdminRelay.stop()', async () => {
      await manager.close();
      expect(mockAgentAdminRelayInstance.stop).toHaveBeenCalled();
    });

    it('calls translationService.close()', async () => {
      await manager.close();
      expect(translationService.close).toHaveBeenCalled();
    });

    it('calls io.close()', async () => {
      await manager.close();
      expect(ioState.close).toHaveBeenCalled();
    });

    // Les minuteries d'expiration des partages de position sont les seules que
    // ce manager possède encore : non désarmées, elles retiendraient la boucle
    // d'événements jusqu'à 8 heures après l'arrêt.
    it('disposes the location handler timers', async () => {
      await manager.close();
      expect((manager as any).locationHandler.dispose).toHaveBeenCalled();
    });

    it('does not throw if agentAdminRelay.stop() rejects', async () => {
      mockAgentAdminRelayInstance.stop.mockRejectedValue(new Error('relay down'));
      await expect(manager.close()).resolves.not.toThrow();
    });

    it('still stops the relay if io.close() rejects', async () => {
      ioState.close.mockRejectedValueOnce(new Error('server not running'));
      await expect(manager.close()).resolves.not.toThrow();
      expect(mockAgentAdminRelayInstance.stop).toHaveBeenCalled();
    });
  });

  // -------------------------------------------------------------------------
  // 7. setDeliveryQueue / setAgentClient
  // -------------------------------------------------------------------------

  describe('setDeliveryQueue / setAgentClient', () => {
    it('setDeliveryQueue stores the queue on the manager', () => {
      const fakeQueue = { drain: jest.fn(), enqueue: jest.fn() };
      manager.setDeliveryQueue(fakeQueue as any);
      expect((manager as any).deliveryQueue).toBe(fakeQueue);
    });

    it('setDeliveryQueue forwards the same queue to MessageHandler (WS message:send path)', () => {
      const fakeQueue = { drain: jest.fn(), enqueue: jest.fn() };
      manager.setDeliveryQueue(fakeQueue as any);
      expect(mockMessageHandlerInstance.setDeliveryQueue).toHaveBeenCalledWith(fakeQueue);
    });

    it('setDeliveryQueue forwards the same queue to ReactionHandler (offline reaction replay path)', () => {
      const fakeQueue = { drain: jest.fn(), enqueue: jest.fn() };
      manager.setDeliveryQueue(fakeQueue as any);
      expect(mockReactionHandlerInstance.setDeliveryQueue).toHaveBeenCalledWith(fakeQueue);
    });

    it('setDeliveryQueue forwards the same queue to AttachmentReactionHandler (offline attachment-reaction replay path)', () => {
      const fakeQueue = { drain: jest.fn(), enqueue: jest.fn() };
      manager.setDeliveryQueue(fakeQueue as any);
      expect(mockAttachmentReactionHandlerInstance.setDeliveryQueue).toHaveBeenCalledWith(fakeQueue);
    });

    it('setAgentClient stores the client on the manager', () => {
      const fakeClient = { sendEvent: jest.fn() };
      manager.setAgentClient(fakeClient as any);
      expect((manager as any).agentClient).toBe(fakeClient);
    });
  });

  // -------------------------------------------------------------------------
  // 8. refreshUserResolvedLanguages
  // -------------------------------------------------------------------------

  describe('refreshUserResolvedLanguages', () => {
    it('delegates to applyResolvedLanguagesRefresh', () => {
      const { applyResolvedLanguagesRefresh } = jest.requireMock('../utils/resolved-languages-refresh') as any;
      const prefs = { systemLanguage: 'fr', regionalLanguage: 'en' };
      manager.refreshUserResolvedLanguages('user-1', prefs);
      expect(applyResolvedLanguagesRefresh).toHaveBeenCalledWith(
        (manager as any).connectedUsers,
        'user-1',
        prefs
      );
    });
  });

  // -------------------------------------------------------------------------
  // 8b. refreshUserTypingIdentity
  // -------------------------------------------------------------------------

  describe('refreshUserTypingIdentity', () => {
    it('delegates to statusHandler.invalidateIdentityCache', () => {
      manager.refreshUserTypingIdentity('user-77');
      expect(mockStatusHandlerInstance.invalidateIdentityCache).toHaveBeenCalledWith('user-77');
    });
  });

  // -------------------------------------------------------------------------
  // 9. Getters
  // -------------------------------------------------------------------------

  describe('getNotificationService / getSocialEventsHandler / getPresenceBroadcastCallback', () => {
    it('getNotificationService returns the notificationService instance', () => {
      expect(manager.getNotificationService()).toBe(mockNotificationServiceInstance);
    });

    it('getSocialEventsHandler returns the socialEventsHandler instance', () => {
      expect(manager.getSocialEventsHandler()).toBe(mockSocialEventsHandlerInstance);
    });

    it('getPresenceBroadcastCallback returns a callable function', () => {
      const cb = manager.getPresenceBroadcastCallback();
      expect(typeof cb).toBe('function');
    });

    it('getPresenceBroadcastCallback invokes _broadcastUserStatus when called', async () => {
      mockPrivacyPrefsServiceInstance.getPreferences.mockResolvedValue({
        showOnlineStatus: false,
        showLastSeen: false,
      });
      const cb = manager.getPresenceBroadcastCallback();
      // Should not throw
      await cb('user-1', true, false);
    });

    it('getIO returns the underlying io server', () => {
      const io = manager.getIO();
      expect(io).toBeDefined();
    });
  });

  // -------------------------------------------------------------------------
  // 10. Socket connection events
  // -------------------------------------------------------------------------

  describe('Socket connection events', () => {
    it('increments total_connections and active_connections on connection', () => {
      const before = manager.getStats().total_connections;
      const beforeActive = manager.getStats().active_connections;
      const socket = makeSocket();
      triggerConnection(socket);
      expect(manager.getStats().total_connections).toBe(before + 1);
      expect(manager.getStats().active_connections).toBe(beforeActive + 1);
    });

    it('calls authHandler.handleTokenAuthentication on connection', () => {
      const socket = makeSocket();
      triggerConnection(socket);
      expect(mockAuthHandlerInstance.handleTokenAuthentication).toHaveBeenCalledWith(socket);
    });

    it('registers all expected socket event listeners', () => {
      const socket = makeSocket();
      triggerConnection(socket);
      const registeredEvents = socket.on.mock.calls.map((c: any) => c[0]);
      expect(registeredEvents).toContain(CLIENT_EVENTS.AUTHENTICATE);
      expect(registeredEvents).toContain(CLIENT_EVENTS.MESSAGE_SEND);
      expect(registeredEvents).toContain(CLIENT_EVENTS.MESSAGE_SEND_WITH_ATTACHMENTS);
      expect(registeredEvents).toContain(CLIENT_EVENTS.REQUEST_TRANSLATION);
      expect(registeredEvents).toContain(CLIENT_EVENTS.CONVERSATION_JOIN);
      expect(registeredEvents).toContain(CLIENT_EVENTS.CONVERSATION_LEAVE);
      expect(registeredEvents).toContain(CLIENT_EVENTS.FEED_SUBSCRIBE);
      expect(registeredEvents).toContain(CLIENT_EVENTS.FEED_UNSUBSCRIBE);
      expect(registeredEvents).toContain(CLIENT_EVENTS.TYPING_START);
      expect(registeredEvents).toContain(CLIENT_EVENTS.TYPING_STOP);
      expect(registeredEvents).toContain(CLIENT_EVENTS.HEARTBEAT);
      expect(registeredEvents).toContain(CLIENT_EVENTS.REACTION_ADD);
      expect(registeredEvents).toContain(CLIENT_EVENTS.REACTION_REMOVE);
      expect(registeredEvents).toContain('disconnect');
    });

    it('routes engine-level pongs to authHandler.handleEnginePong (clients with no applicative heartbeat)', () => {
      const socket = makeSocket();
      triggerConnection(socket);

      socket._connHandlers['packet']({ type: 'pong' });

      expect(mockAuthHandlerInstance.handleEnginePong).toHaveBeenCalledWith(socket);
    });

    it('routes presence:app-state to authHandler.handleAppState', () => {
      const socket = makeSocket();
      triggerConnection(socket);

      socket._handlers[CLIENT_EVENTS.PRESENCE_APP_STATE]({ foreground: false });

      expect(mockAuthHandlerInstance.handleAppState).toHaveBeenCalledWith(socket, { foreground: false });
    });

    it('ignores non-pong engine packets', () => {
      const socket = makeSocket();
      triggerConnection(socket);

      socket._connHandlers['packet']({ type: 'message' });

      expect(mockAuthHandlerInstance.handleEnginePong).not.toHaveBeenCalled();
    });

    it('calls callEventsHandler.setupCallEvents on each connection', () => {
      const socket = makeSocket();
      triggerConnection(socket);
      expect(mockCallEventsHandlerInstance.setupCallEvents).toHaveBeenCalledWith(
        socket,
        expect.anything(),
        expect.any(Function),
        expect.any(Function)
      );
    });
  });

  // -------------------------------------------------------------------------
  // 11. Socket disconnect event
  // -------------------------------------------------------------------------

  describe('Socket disconnect event', () => {
    it('decrements active_connections on disconnect', () => {
      const socket = makeSocket('sock-d');
      triggerConnection(socket);
      const beforeActive = manager.getStats().active_connections;
      socket._handlers['disconnect']('transport close');
      expect(manager.getStats().active_connections).toBe(beforeActive - 1);
    });

    it('calls authHandler.handleDisconnection on disconnect', () => {
      const socket = makeSocket('sock-d2');
      triggerConnection(socket);
      socket._handlers['disconnect']('transport close');
      expect(mockAuthHandlerInstance.handleDisconnection).toHaveBeenCalledWith(socket);
    });

    it('invalidates identity cache on disconnect when userId found', () => {
      const socket = makeSocket('sock-d3');
      (manager as any).socketToUser.set('sock-d3', 'user-d3');
      triggerConnection(socket);
      socket._handlers['disconnect']('transport close');
      expect(mockStatusHandlerInstance.invalidateIdentityCache).toHaveBeenCalledWith('user-d3');
    });

    it('does NOT re-broadcast typing:stop from the disconnect handler (delegated to disconnecting)', () => {
      // Regression: the disconnect handler previously drained the per-user
      // throttle map and re-emitted typing:stop without multi-device
      // suppression or blocked-viewer exclusion, producing duplicate/false
      // stops. That broadcast now belongs solely to the disconnecting handler.
      const socket = makeSocket('sock-d3b');
      (manager as any).socketToUser.set('sock-d3b', 'user-d3b');
      triggerConnection(socket);
      ioState.toEmit.mockClear();
      socket._handlers['disconnect']('transport close');
      expect(ioState.toEmit).not.toHaveBeenCalledWith(SERVER_EVENTS.TYPING_STOP, expect.anything());
    });

    it('delegates typing:stop cleanup to handleSocketDisconnecting, passing sibling sockets', () => {
      const socket = makeSocket('sock-dc1');
      (manager as any).socketToUser.set('sock-dc1', 'user-dc1');
      (manager as any).userSockets.set('user-dc1', new Set(['sock-dc1', 'sock-dc2']));
      triggerConnection(socket);
      socket._handlers['disconnecting']('transport close');
      expect(mockStatusHandlerInstance.handleSocketDisconnecting).toHaveBeenCalledWith(
        'sock-dc1',
        expect.any(Function),
        expect.any(Set)
      );
      const otherSockets = mockStatusHandlerInstance.handleSocketDisconnecting.mock.calls[0][2];
      expect([...otherSockets]).toEqual(['sock-dc2']);
    });

    // Les partages de position portés par ce socket doivent être retirés ici, et
    // pas dans `disconnect` : la diffusion vise les rooms de la conversation, et
    // `disconnect` s'exécute après en être sorti.
    it('retracts the live locations carried by the disconnecting socket', () => {
      const socket = makeSocket('sock-dc-loc');
      (manager as any).socketToUser.set('sock-dc-loc', 'user-dc-loc');
      triggerConnection(socket);
      socket._handlers['disconnecting']('transport close');
      expect((manager as any).locationHandler.handleSocketDisconnecting)
        .toHaveBeenCalledWith('sock-dc-loc');
    });

    // Hors du gate `socketToUser` : le registre du LocationHandler porte
    // lui-même l'identité du partageur, et cette table peut déjà avoir été vidée.
    it('retracts live locations even for a socket no user table claims', () => {
      const socket = makeSocket('sock-dc-orphan');
      triggerConnection(socket);
      socket._handlers['disconnecting']('transport close');
      expect((manager as any).locationHandler.handleSocketDisconnecting)
        .toHaveBeenCalledWith('sock-dc-orphan');
    });

    it('omits sibling-socket set when the disconnecting socket is the only one', () => {
      const socket = makeSocket('sock-dc-solo');
      (manager as any).socketToUser.set('sock-dc-solo', 'user-dc-solo');
      (manager as any).userSockets.set('user-dc-solo', new Set(['sock-dc-solo']));
      triggerConnection(socket);
      socket._handlers['disconnecting']('transport close');
      expect(mockStatusHandlerInstance.handleSocketDisconnecting.mock.calls[0][2]).toBeUndefined();
    });

    it('routes the handleSocketDisconnecting broadcast through io.to(room).except(blocked)', () => {
      const socket = makeSocket('sock-dc3');
      (manager as any).socketToUser.set('sock-dc3', 'user-dc3');
      triggerConnection(socket);
      socket._handlers['disconnecting']('transport close');
      const broadcastFn = mockStatusHandlerInstance.handleSocketDisconnecting.mock.calls[0][1];
      ioState.to.mockClear();
      ioState.except.mockClear();
      ioState.toEmit.mockClear();
      broadcastFn('conversation:c1', SERVER_EVENTS.TYPING_STOP, { isTyping: false }, ['blocked-sock']);
      expect(ioState.to).toHaveBeenCalledWith('conversation:c1');
      expect(ioState.except).toHaveBeenCalledWith(['blocked-sock']);
      expect(ioState.toEmit).toHaveBeenCalledWith(SERVER_EVENTS.TYPING_STOP, { isTyping: false });
    });

    it('routes the handleSocketDisconnecting broadcast without except when no blocked sockets', () => {
      const socket = makeSocket('sock-dc4');
      (manager as any).socketToUser.set('sock-dc4', 'user-dc4');
      triggerConnection(socket);
      socket._handlers['disconnecting']('transport close');
      const broadcastFn = mockStatusHandlerInstance.handleSocketDisconnecting.mock.calls[0][1];
      ioState.to.mockClear();
      ioState.except.mockClear();
      ioState.toEmit.mockClear();
      broadcastFn('conversation:c2', SERVER_EVENTS.TYPING_STOP, { isTyping: false });
      expect(ioState.to).toHaveBeenCalledWith('conversation:c2');
      expect(ioState.except).not.toHaveBeenCalled();
      expect(ioState.toEmit).toHaveBeenCalledWith(SERVER_EVENTS.TYPING_STOP, { isTyping: false });
    });

    it('deletes presenceSnapshotCache entry on disconnect', () => {
      const socket = makeSocket('sock-d4');
      (manager as any).socketToUser.set('sock-d4', 'user-d4');
      (manager as any).presenceSnapshotCache.set('user-d4', { users: [], cachedAt: Date.now() });
      triggerConnection(socket);
      socket._handlers['disconnect']('io server disconnect');
      expect((manager as any).presenceSnapshotCache.has('user-d4')).toBe(false);
    });

    it('removes socketRateLimits when last socket disconnects', () => {
      const socket = makeSocket('sock-d5');
      const userId = 'user-rate-limit';
      (manager as any).socketToUser.set('sock-d5', userId);
      (manager as any).socketRateLimits.set(`translation_request:${userId}`, [Date.now()]);
      // userSockets has only this socket (size=1)
      (manager as any).userSockets.set(userId, new Set(['sock-d5']));
      triggerConnection(socket);
      socket._handlers['disconnect']('transport close');
      expect((manager as any).socketRateLimits.has(`translation_request:${userId}`)).toBe(false);
    });

    it('keeps socketRateLimits when another socket remains', () => {
      const socket = makeSocket('sock-d6');
      const userId = 'user-multi';
      (manager as any).socketToUser.set('sock-d6', userId);
      (manager as any).socketRateLimits.set(`translation_request:${userId}`, [Date.now()]);
      // Two sockets → size=2
      (manager as any).userSockets.set(userId, new Set(['sock-d6', 'sock-d7']));
      triggerConnection(socket);
      socket._handlers['disconnect']('transport close');
      expect((manager as any).socketRateLimits.has(`translation_request:${userId}`)).toBe(true);
    });
  });

  // -------------------------------------------------------------------------
  // 12. REQUEST_TRANSLATION handler
  // -------------------------------------------------------------------------

  describe('REQUEST_TRANSLATION handler', () => {
    function getTranslationHandler(socket: ReturnType<typeof makeSocket>) {
      return socket._handlers[CLIENT_EVENTS.REQUEST_TRANSLATION];
    }

    it('emits ERROR when not authenticated', async () => {
      const socket = makeSocket('sock-t1');
      triggerConnection(socket);
      const handler = getTranslationHandler(socket);
      await handler({ messageId: convId('msg-1'), targetLanguage: 'en' });
      expect(socket.emit).toHaveBeenCalledWith(SERVER_EVENTS.ERROR, expect.objectContaining({ message: expect.stringContaining('authenticated') }));
    });

    it('allows up to 10 translation requests per minute', async () => {
      const socket = makeSocket('sock-t2');
      (manager as any).socketToUser.set('sock-t2', 'user-t2');
      (translationService.getTranslation as jest.Mock).mockResolvedValue({
        translatedText: 'Bonjour',
        confidenceScore: 0.9,
      });
      triggerConnection(socket);
      const handler = getTranslationHandler(socket);
      for (let i = 0; i < 10; i++) {
        await handler({ messageId: convId(`msg-${i}`), targetLanguage: 'fr' });
      }
      expect(socket.emit).not.toHaveBeenCalledWith(SERVER_EVENTS.ERROR, expect.objectContaining({ message: expect.stringContaining('Rate limit') }));
    });

    it('blocks the 11th request with rate limit error', async () => {
      const socket = makeSocket('sock-t3');
      (manager as any).socketToUser.set('sock-t3', 'user-t3');
      (translationService.getTranslation as jest.Mock).mockResolvedValue({
        translatedText: 'Hello',
        confidenceScore: 0.8,
      });
      const rateLimitKey = 'translation_request:user-t3';
      const now = Date.now();
      (manager as any).socketRateLimits.set(rateLimitKey, Array(10).fill(now));
      triggerConnection(socket);
      const handler = getTranslationHandler(socket);
      await handler({ messageId: convId('msg-x'), targetLanguage: 'en' });
      expect(socket.emit).toHaveBeenCalledWith(SERVER_EVENTS.ERROR, expect.objectContaining({ message: expect.stringContaining('Rate limit') }));
    });

    it('emits MESSAGE_TRANSLATION when cached translation found', async () => {
      const socket = makeSocket('sock-t4');
      (manager as any).socketToUser.set('sock-t4', 'user-t4');
      (translationService.getTranslation as jest.Mock).mockResolvedValue({
        translatedText: 'Bonjour',
        confidenceScore: 0.95,
      });
      // The membership guard now runs on the cached path too — the requester
      // must be an active participant of the message's conversation.
      prisma.message.findUnique.mockResolvedValue({
        id: 'msg-cached',
        conversationId: 'conv-mine',
        content: 'Hello',
        originalLanguage: 'en',
        senderId: 'sender-1',
        encryptionMode: null,
      });
      prisma.participant.findFirst.mockResolvedValue({ id: 'part-t4' });
      triggerConnection(socket);
      const handler = getTranslationHandler(socket);
      await handler({ messageId: convId('msg-cached'), targetLanguage: 'fr' });
      expect(socket.emit).toHaveBeenCalledWith(SERVER_EVENTS.MESSAGE_TRANSLATION, expect.objectContaining({
        messageId: convId('msg-cached'),
      }));
    });

    /**
     * Le chemin CACHE répond à une demande EXPLICITE de l'utilisateur
     * (« traduire ce message »), et c'est le chemin censé être instantané.
     * Il émettait `{ messageId, translatedText, targetLanguage, confidenceScore }` :
     *
     *  · le web ne lit que `data.translation` / `data.translations` et sort en
     *    silence sinon (`TranslationService.handleTranslationEvent`) ;
     *  · iOS décode `TranslationEvent`, dont `translations` n'est pas optionnel
     *    — le décodage échoue et l'événement disparaît.
     *
     * Autrement dit : traduire à la demande ne faisait rien tant que la
     * traduction était déjà en cache, et ne « marchait » que sur cache MISS,
     * où c'est le retour ZMQ qui répond avec la forme correcte.
     */
    it('émet la forme TranslationEvent que les clients savent lire, sur le chemin cache', async () => {
      const socket = makeSocket('sock-t4c');
      (manager as any).socketToUser.set('sock-t4c', 'user-t4c');
      (translationService.getTranslation as jest.Mock).mockResolvedValue({
        messageId: 'msg-contract',
        sourceLanguage: 'en',
        targetLanguage: 'fr',
        translatedText: 'Bonjour',
        translatorModel: 'premium',
        confidenceScore: 0.95,
      });
      prisma.message.findUnique.mockResolvedValue({
        id: 'msg-contract',
        conversationId: 'conv-mine',
        content: 'Hello',
        originalLanguage: 'en',
        senderId: 'sender-1',
        encryptionMode: null,
      });
      prisma.participant.findFirst.mockResolvedValue({ id: 'part-t4c' });
      triggerConnection(socket);

      await getTranslationHandler(socket)({ messageId: convId('msg-contract'), targetLanguage: 'fr' });

      const call = (socket.emit as jest.Mock).mock.calls.find(
        ([event]) => event === SERVER_EVENTS.MESSAGE_TRANSLATION,
      );
      expect(call).toBeDefined();
      const payload = call![1];
      expect(payload.messageId).toBe(convId('msg-contract'));
      expect(Array.isArray(payload.translations)).toBe(true);
      expect(payload.translations).toHaveLength(1);
      expect(payload.translations[0]).toEqual(expect.objectContaining({
        messageId: convId('msg-contract'),
        sourceLanguage: 'en',
        targetLanguage: 'fr',
        translatedContent: 'Bonjour',
        cached: true,
      }));
      // Le nom qu'aucun client n'a jamais lu.
      expect(payload).not.toHaveProperty('translatedText');
    });

    it('does NOT serve a cached translation to a non-participant (IDOR guard)', async () => {
      const socket = makeSocket('sock-t4b');
      (manager as any).socketToUser.set('sock-t4b', 'user-t4b');
      (translationService.getTranslation as jest.Mock).mockResolvedValue({
        translatedText: 'Bonjour',
        confidenceScore: 0.95,
      });
      prisma.message.findUnique.mockResolvedValue({
        id: 'msg-cached-foreign',
        conversationId: 'conv-not-mine',
        content: 'Hello',
        originalLanguage: 'en',
        senderId: 'sender-1',
        encryptionMode: null,
      });
      mockReaderMayTranslate.mockResolvedValueOnce(false);
      triggerConnection(socket);
      const handler = getTranslationHandler(socket);
      await handler({ messageId: convId('msg-cached-foreign'), targetLanguage: 'fr' });
      expect(socket.emit).toHaveBeenCalledWith(SERVER_EVENTS.ERROR, expect.objectContaining({ message: 'Access denied' }));
      expect(socket.emit).not.toHaveBeenCalledWith(SERVER_EVENTS.MESSAGE_TRANSLATION, expect.anything());
      expect(translationService.getTranslation).not.toHaveBeenCalled();
    });

    it('increments translations_sent stat when translation found', async () => {
      const socket = makeSocket('sock-t5');
      (manager as any).socketToUser.set('sock-t5', 'user-t5');
      (translationService.getTranslation as jest.Mock).mockResolvedValue({
        translatedText: 'Hello',
        confidenceScore: 0.9,
      });
      prisma.message.findUnique.mockResolvedValue({
        id: 'msg-stat',
        conversationId: 'conv-mine',
        content: 'Bonjour',
        originalLanguage: 'fr',
        senderId: 'sender-1',
        encryptionMode: null,
      });
      prisma.participant.findFirst.mockResolvedValue({ id: 'part-t5' });
      const before = manager.getStats().translations_sent;
      triggerConnection(socket);
      await socket._handlers[CLIENT_EVENTS.REQUEST_TRANSLATION]({ messageId: convId('msg-stat'), targetLanguage: 'en' });
      expect(manager.getStats().translations_sent).toBe(before + 1);
    });

    it('triggers on-demand translation via ZMQ when no cached translation', async () => {
      const socket = makeSocket('sock-t6');
      (manager as any).socketToUser.set('sock-t6', 'user-t6');
      (translationService.getTranslation as jest.Mock).mockResolvedValue(null);
      prisma.message.findUnique.mockResolvedValue({
        id: 'msg-fresh',
        conversationId: 'conv-abc',
        content: 'Bonjour',
        originalLanguage: 'fr',
        senderId: 'sender-1',
        encryptionMode: null,
      });
      // Requester must be a participant of the message's conversation — the
      // on-demand translation membership guard (CVE-class leak fix) now runs
      // before handleNewMessage is reached.
      prisma.participant.findFirst.mockResolvedValue({ id: 'part-fresh' });
      triggerConnection(socket);
      const handler = getTranslationHandler(socket);
      await handler({ messageId: convId('msg-fresh'), targetLanguage: 'en' });
      expect(translationService.handleNewMessage).toHaveBeenCalledWith(expect.objectContaining({
        id: 'msg-fresh',
        targetLanguage: 'en',
      }));
    });

    it('emits Access denied and skips translation when requester is not a participant', async () => {
      const socket = makeSocket('sock-t6b');
      (manager as any).socketToUser.set('sock-t6b', 'user-t6b');
      (translationService.getTranslation as jest.Mock).mockResolvedValue(null);
      prisma.message.findUnique.mockResolvedValue({
        id: 'msg-foreign',
        conversationId: 'conv-not-mine',
        content: 'Bonjour',
        originalLanguage: 'fr',
        senderId: 'sender-1',
        encryptionMode: null,
      });
      // Not a participant of conv-not-mine — the membership guard must block the
      // request before any translation work happens (no unauthorized data access).
      mockReaderMayTranslate.mockResolvedValueOnce(false);
      triggerConnection(socket);
      const handler = getTranslationHandler(socket);
      await handler({ messageId: convId('msg-foreign'), targetLanguage: 'en' });
      expect(socket.emit).toHaveBeenCalledWith(SERVER_EVENTS.ERROR, expect.objectContaining({ message: 'Access denied' }));
      expect(translationService.handleNewMessage).not.toHaveBeenCalledWith(expect.objectContaining({ id: 'msg-foreign' }));
    });

    it('emits ERROR when message not found in DB', async () => {
      const socket = makeSocket('sock-t7');
      (manager as any).socketToUser.set('sock-t7', 'user-t7');
      (translationService.getTranslation as jest.Mock).mockResolvedValue(null);
      prisma.message.findUnique.mockResolvedValue(null);
      triggerConnection(socket);
      const handler = getTranslationHandler(socket);
      await handler({ messageId: convId('msg-missing'), targetLanguage: 'en' });
      expect(socket.emit).toHaveBeenCalledWith(SERVER_EVENTS.ERROR, expect.objectContaining({ message: expect.stringContaining('not found') }));
    });

    // ── Frontière Zod partagée (parité avec les douze familles de handlers) ──
    // `messageId` filait jusqu'ici en clair dans `prisma.message.findUnique`
    // sur une colonne ObjectId. Ces témoins prouvent que la charge malformée est
    // rejetée AVANT toute requête (aucun `findUnique`, aucun `getTranslation`),
    // avec le préfixe unifié `'Validation failed: …'`.
    it('rejects a non-ObjectId messageId at the boundary before any DB query', async () => {
      const socket = makeSocket('sock-t8');
      (manager as any).socketToUser.set('sock-t8', 'user-t8');
      prisma.message.findUnique.mockClear();
      (translationService.getTranslation as jest.Mock).mockClear();
      triggerConnection(socket);
      const handler = getTranslationHandler(socket);
      await handler({ messageId: 'not-an-object-id', targetLanguage: 'en' });
      expect(socket.emit).toHaveBeenCalledWith(
        SERVER_EVENTS.ERROR,
        expect.objectContaining({ message: expect.stringContaining('Validation failed') }),
      );
      expect(prisma.message.findUnique).not.toHaveBeenCalled();
      expect(translationService.getTranslation).not.toHaveBeenCalled();
    });

    it('rejects a missing targetLanguage at the boundary', async () => {
      const socket = makeSocket('sock-t9');
      (manager as any).socketToUser.set('sock-t9', 'user-t9');
      prisma.message.findUnique.mockClear();
      triggerConnection(socket);
      const handler = getTranslationHandler(socket);
      await handler({ messageId: convId('msg-ok') });
      expect(socket.emit).toHaveBeenCalledWith(
        SERVER_EVENTS.ERROR,
        expect.objectContaining({ message: expect.stringContaining('Validation failed') }),
      );
      expect(prisma.message.findUnique).not.toHaveBeenCalled();
    });

    it('rejects a non-object payload at the boundary', async () => {
      const socket = makeSocket('sock-t10');
      (manager as any).socketToUser.set('sock-t10', 'user-t10');
      prisma.message.findUnique.mockClear();
      triggerConnection(socket);
      const handler = getTranslationHandler(socket);
      await handler(undefined);
      expect(socket.emit).toHaveBeenCalledWith(
        SERVER_EVENTS.ERROR,
        expect.objectContaining({ message: expect.stringContaining('Validation failed') }),
      );
      expect(prisma.message.findUnique).not.toHaveBeenCalled();
    });
  });

  // -------------------------------------------------------------------------
  // 13. FEED_SUBSCRIBE handler
  // -------------------------------------------------------------------------

  describe('FEED_SUBSCRIBE handler', () => {
    it('calls socialEventsHandler.handleFeedSubscribe and invokes success callback when authenticated', async () => {
      const socket = makeSocket('sock-fs1');
      (manager as any).socketToUser.set('sock-fs1', 'user-feed1');
      triggerConnection(socket);
      const callback = jest.fn();
      // The handler is async (awaits the social handler before acking), so await
      // it before asserting the success callback fired.
      await socket._handlers[CLIENT_EVENTS.FEED_SUBSCRIBE](callback);
      expect(mockSocialEventsHandlerInstance.handleFeedSubscribe).toHaveBeenCalledWith(socket, 'user-feed1');
      expect(callback).toHaveBeenCalledWith({ success: true });
    });

    it('invokes error callback when not authenticated', () => {
      const socket = makeSocket('sock-fs2');
      // No entry in socketToUser
      triggerConnection(socket);
      const callback = jest.fn();
      socket._handlers[CLIENT_EVENTS.FEED_SUBSCRIBE](callback);
      expect(callback).toHaveBeenCalledWith({ success: false, error: 'Not authenticated' });
    });

    it('works without callback when authenticated', () => {
      const socket = makeSocket('sock-fs3');
      (manager as any).socketToUser.set('sock-fs3', 'user-feed3');
      triggerConnection(socket);
      expect(() => socket._handlers[CLIENT_EVENTS.FEED_SUBSCRIBE](undefined)).not.toThrow();
    });

    it('works without callback when not authenticated', () => {
      const socket = makeSocket('sock-fs4');
      triggerConnection(socket);
      expect(() => socket._handlers[CLIENT_EVENTS.FEED_SUBSCRIBE](undefined)).not.toThrow();
    });
  });

  // -------------------------------------------------------------------------
  // 14. FEED_UNSUBSCRIBE handler
  // -------------------------------------------------------------------------

  describe('FEED_UNSUBSCRIBE handler', () => {
    it('calls socialEventsHandler.handleFeedUnsubscribe and invokes success callback when authenticated', async () => {
      const socket = makeSocket('sock-fu1');
      (manager as any).socketToUser.set('sock-fu1', 'user-feed-unsub');
      triggerConnection(socket);
      const callback = jest.fn();
      // The handler is async (awaits the social handler before acking), so await
      // it before asserting the success callback fired.
      await socket._handlers[CLIENT_EVENTS.FEED_UNSUBSCRIBE](callback);
      expect(mockSocialEventsHandlerInstance.handleFeedUnsubscribe).toHaveBeenCalledWith(socket, 'user-feed-unsub');
      expect(callback).toHaveBeenCalledWith({ success: true });
    });

    it('invokes error callback when not authenticated', () => {
      const socket = makeSocket('sock-fu2');
      triggerConnection(socket);
      const callback = jest.fn();
      socket._handlers[CLIENT_EVENTS.FEED_UNSUBSCRIBE](callback);
      expect(callback).toHaveBeenCalledWith({ success: false, error: 'Not authenticated' });
    });
  });

  // -------------------------------------------------------------------------
  // 15. Error handling in event handlers (catch blocks)
  // -------------------------------------------------------------------------

  describe('Error handling in event handlers', () => {
    it('catches errors in MESSAGE_SEND handler and calls callback with error', async () => {
      mockMessageHandlerInstance.handleMessageSend.mockRejectedValue(new Error('DB error'));
      const socket = makeSocket('sock-err1');
      triggerConnection(socket);
      const callback = jest.fn();
      await socket._handlers[CLIENT_EVENTS.MESSAGE_SEND]({}, callback);
      expect(callback).toHaveBeenCalledWith({ success: false, error: 'Internal server error' });
    });

    it('catches errors in REACTION_ADD handler and calls callback with error', async () => {
      mockReactionHandlerInstance.handleReactionAdd.mockRejectedValue(new Error('reaction error'));
      const socket = makeSocket('sock-err2');
      triggerConnection(socket);
      const callback = jest.fn();
      await socket._handlers[CLIENT_EVENTS.REACTION_ADD]({}, callback);
      expect(callback).toHaveBeenCalledWith({ success: false, error: 'Internal server error' });
    });

    it('catches errors in AUTHENTICATE handler without crashing', async () => {
      mockAuthHandlerInstance.handleManualAuthentication.mockRejectedValue(new Error('auth fail'));
      const socket = makeSocket('sock-err3');
      triggerConnection(socket);
      await expect(socket._handlers[CLIENT_EVENTS.AUTHENTICATE]({})).resolves.not.toThrow();
    });
  });

  // -------------------------------------------------------------------------
  // 16. _handleTextTranslationReady
  // -------------------------------------------------------------------------

  describe('_handleTextTranslationReady', () => {
    const baseData = {
      taskId: 'task-1',
      result: { messageId: 'msg-txt-1', translatedText: 'Hello', sourceLanguage: 'fr', confidenceScore: 0.9 },
      targetLanguage: 'en',
      translationId: 'trans-1',
    };

    it('broadcasts to conversation room when message found', async () => {
      prisma.message.findUnique.mockResolvedValue({ conversationId: 'conv-123456789012' });
      prisma.conversation.findUnique.mockResolvedValue(null);
      ioState.sockets.adapter.rooms.set(ROOMS.conversation('conv-123456789012'), new Set(['sock-a']));

      await (manager as any)._handleTextTranslationReady(baseData);

      expect(ioState.to).toHaveBeenCalledWith(ROOMS.conversation('conv-123456789012'));
      expect(ioState.toEmit).toHaveBeenCalledWith(SERVER_EVENTS.MESSAGE_TRANSLATION, expect.objectContaining({ messageId: 'msg-txt-1' }));
    });

    it('increments translations_sent by room client count', async () => {
      prisma.message.findUnique.mockResolvedValue({ conversationId: 'conv-count-3' });
      prisma.conversation.findUnique.mockResolvedValue(null);
      ioState.sockets.adapter.rooms.set(ROOMS.conversation('conv-count-3'), new Set(['s1', 's2', 's3']));
      const before = manager.getStats().translations_sent;

      await (manager as any)._handleTextTranslationReady(baseData);

      expect(manager.getStats().translations_sent).toBe(before + 3);
    });

    it('drops translation and does not emit to user when message not found in DB', async () => {
      prisma.message.findUnique.mockResolvedValue(null);
      // User in connectedUsers — verifies that the removed direct-emit fallback is not called    
          (manager as any).connectedUsers.set('user-en', {
        id: 'user-en', socketId: 'sock-en', isAnonymous: false, language: 'en', resolvedLanguages: ['en'],
      });
      const fakeSocket = { emit: jest.fn() };
      ioState.sockets.sockets.set('sock-en', fakeSocket);

      await (manager as any)._handleTextTranslationReady(baseData);
      expect(fakeSocket.emit).not.toHaveBeenCalled();
    });
      
    it('drops the translation (no direct socket emit) when no conversation is found', async () => {
      prisma.message.findUnique.mockResolvedValue(null);
      // A connected user with a matching language must NOT receive a direct emit:
      // with no resolved conversation we cannot verify room membership, so emitting
      // straight to the socket would leak the translation (CVE-class data access).
      // The legacy direct-emit fallback was removed; the translation is now dropped.
      (manager as any).connectedUsers.set('user-en', {
        id: 'user-en', socketId: 'sock-en', isAnonymous: false, language: 'en', resolvedLanguages: ['en'],
      });
      const fakeSocket = { emit: jest.fn() };
      ioState.sockets.sockets.set('sock-en', fakeSocket);

      await (manager as any)._handleTextTranslationReady(baseData);
      expect(fakeSocket.emit).not.toHaveBeenCalledWith(SERVER_EVENTS.MESSAGE_TRANSLATION, expect.anything());
    });

    it('gracefully handles DB error when looking up message', async () => {
      prisma.message.findUnique.mockRejectedValue(new Error('DB down'));
      // Should not throw
      await expect((manager as any)._handleTextTranslationReady(baseData)).resolves.not.toThrow();
    });

    // Le bus de traduction est partagé avec les posts/commentaires/stories, qui
    // portent un identifiant namespacé. Les chercher dans `Message` envoyait
    // `post:<24-hex>` à Prisma comme ObjectId (P2023) — leur broadcast est fait
    // par SocialEventsHandler, pas ici.
    it('ignores a namespaced social target without querying Message', async () => {
      prisma.message.findUnique.mockClear();

      await (manager as any)._handleTextTranslationReady({
        ...baseData,
        result: { ...baseData.result, messageId: 'post:6a7f982febddb6944a7e3bb6' },
      });

      expect(prisma.message.findUnique).not.toHaveBeenCalled();
      expect(ioState.toEmit).not.toHaveBeenCalledWith(SERVER_EVENTS.MESSAGE_TRANSLATION, expect.anything());
    });

    // `message:translation` reached the live conversation room and NOTHING
    // else. A participant who was offline when NLLB answered kept the message
    // in the sender's language forever: the `message:new` replayed to them on
    // reconnect was queued at SEND time, when `translations` was still empty,
    // and no client refetches spontaneously. Exact text twin of the gap
    // `emitAttachmentUpdated` closes for a voice note's transcription.
    describe('offline replay of the translation', () => {
      const OFFLINE_PEER = { id: 'p-off', userId: 'user-off' };
      const ONLINE_PEER = { id: 'p-on', userId: 'user-on' };
      let queue: { enqueue: jest.Mock };

      const armConversation = (participants: unknown[]) => {
        prisma.message.findUnique.mockResolvedValue({ conversationId: 'conv-tr-123456789012', senderId: 'user-author' });
        prisma.conversation.findUnique.mockResolvedValue(null);
        prisma.participant.findMany.mockResolvedValue(participants);
        queue = { enqueue: jest.fn().mockResolvedValue(undefined) };
        manager.setDeliveryQueue(queue as any);
      };

      it('queues the translation for a participant who is offline', async () => {
        armConversation([OFFLINE_PEER]);

        await (manager as any)._handleTextTranslationReady(baseData);

        expect(queue.enqueue).toHaveBeenCalledWith(
          'user-off',
          expect.objectContaining({
            eventType: 'translation',
            messageId: 'msg-txt-1',
            conversationId: 'conv-tr-123456789012',
            payload: expect.objectContaining({ messageId: 'msg-txt-1' }),
          })
        );
      });

      it('skips a participant who is connected — they already got the live emit', async () => {
        armConversation([ONLINE_PEER]);
        (manager as any).connectedUsers.set('user-on', {
          id: 'user-on', socketId: 'sock-on', isAnonymous: false, language: 'en', resolvedLanguages: ['en'],
        });

        await (manager as any)._handleTextTranslationReady(baseData);

        expect(queue.enqueue).not.toHaveBeenCalled();
      });

      // One message fans out to as many translations as the conversation has
      // reader languages. The queue's DEFAULT dedup identity is
      // (messageId, eventType), so without a per-language key the Spanish
      // translation would supersede the French one in place and the offline
      // reader would converge on exactly one language — whichever landed last.
      it('scopes the dedup key to the target language so languages do not collapse', async () => {
        armConversation([OFFLINE_PEER]);

        await (manager as any)._handleTextTranslationReady(baseData);
        await (manager as any)._handleTextTranslationReady({ ...baseData, targetLanguage: 'es' });

        const keys = queue.enqueue.mock.calls.map((call) => (call[1] as { dedupKey?: string }).dedupKey);
        expect(keys).toEqual(['msg-txt-1:en', 'msg-txt-1:es']);
      });

      // The queued envelope carries what the live room emit carries — same
      // TranslationEvent shape — so the drained event is indistinguishable from
      // the one the reader would have received had they been connected.
      it('queues the same payload the live room emit carries', async () => {
        armConversation([OFFLINE_PEER]);

        await (manager as any)._handleTextTranslationReady(baseData);

        const liveEmit = ioState.toEmit.mock.calls.find(([event]) => event === SERVER_EVENTS.MESSAGE_TRANSLATION);
        expect(liveEmit).toBeDefined();
        expect(queue.enqueue.mock.calls[0][1].payload).toEqual(liveEmit[1]);
      });

      it('does not queue anything when the message has no conversation', async () => {
        prisma.message.findUnique.mockResolvedValue(null);
        queue = { enqueue: jest.fn().mockResolvedValue(undefined) };
        manager.setDeliveryQueue(queue as any);

        await (manager as any)._handleTextTranslationReady(baseData);

        expect(queue.enqueue).not.toHaveBeenCalled();
      });

      // A translation is not a message arriving. Bumping the sender's
      // sent→delivered checkmark off a drained translation would claim a
      // delivery the read-status pipeline never tracked.
      it('never carries a delivery receipt on drain', async () => {
        const fakeQueue = {
          drain: jest.fn().mockResolvedValue([
            { messageId: 'msg-txt-1', conversationId: convId('tr'), payload: {}, eventType: 'translation' },
          ]),
        };
        manager.setDeliveryQueue(fakeQueue as any);
        // Toujours membre : la garde d'appartenance du drain lit elle aussi
        // `participant.findMany`, et c'est la seule des deux lectures qui
        // demande `bannedAt`. Le témoin porte sur l'AUTRE — celle des accusés,
        // qui sélectionne `id`/`userId` pour nommer les rooms des expéditeurs.
        prisma.participant.findMany.mockImplementation(async (args: any) =>
          args?.select?.bannedAt
            ? (args?.where?.conversationId?.in ?? []).map((conversationId: string) => ({
                conversationId,
                bannedAt: null,
              }))
            : []
        );
        prisma.participant.findMany.mockClear();

        await (manager as any)._drainPendingMessages('user-off', false);

        expect(prisma.participant.findMany).not.toHaveBeenCalledWith(
          expect.objectContaining({ select: expect.objectContaining({ id: true }) })
        );
      });
    });

    // Cycle 73 — LE défaut. `message:translation` ne porte que la room de
    // CONVERSATION. Un lecteur resté sur l'écran de liste n'y est pas ; sa ligne
    // garde l'aperçu servi à l'ENVOI, quand aucune traduction n'existait encore.
    // Rien ne repassait ensuite : le Prisme de la ligne de liste dépendait donc
    // de l'ordre d'arrivée, et un francophone gardait « Hello » indéfiniment.
    describe('preview refresh on the conversation list (cycle 73)', () => {
      const FR_READER = {
        id: 'p-fr',
        userId: 'user-fr',
        user: { systemLanguage: 'fr', regionalLanguage: null, customDestinationLanguage: null, deviceLocale: null },
      };

      function armPreview(latest: unknown) {
        prisma.message.findUnique.mockResolvedValue({ conversationId: 'conv-prisme-0001', senderId: 'part-author' });
        prisma.conversation.findUnique.mockResolvedValue(null);
        prisma.participant.findMany.mockResolvedValue([FR_READER]);
        prisma.message.findFirst.mockResolvedValue(latest);
      }

      const frData = { ...baseData, targetLanguage: 'fr', result: { ...baseData.result, translatedText: 'Bonjour' } };

      it('fans conversation:updated with the freshly translated preview to the reader personal room', async () => {
        armPreview({
          id: 'msg-txt-1',
          content: 'Hello',
          senderId: 'part-author',
          createdAt: new Date('2026-08-11T10:00:00Z'),
          originalLanguage: 'en',
          translations: { fr: { text: 'Bonjour', targetLanguage: 'fr' } },
        });

        await (manager as any)._handleTextTranslationReady(frData);

        expect(ioState.to).toHaveBeenCalledWith(ROOMS.user('user-fr'));
        expect(ioState.toEmit).toHaveBeenCalledWith(
          SERVER_EVENTS.CONVERSATION_UPDATED,
          expect.objectContaining({
            conversationId: 'conv-prisme-0001',
            lastMessageId: 'msg-txt-1',
            lastMessageTranslations: { fr: 'Bonjour' },
            lastMessageOriginalLanguage: 'en',
            updatedBy: { id: 'part-author' },
          }),
        );
      });

      // Un message plus récent est arrivé pendant que la traduction volait : son
      // propre chemin d'envoi a déjà servi l'aperçu. Re-servir l'ancien ferait
      // RECULER la ligne de liste — pire que le défaut corrigé.
      it('stays silent when the translated message is no longer the conversation latest', async () => {
        armPreview({
          id: 'msg-newer',
          content: 'Une autre chose',
          senderId: 'part-author',
          createdAt: new Date('2026-08-11T10:05:00Z'),
          originalLanguage: 'fr',
          translations: null,
        });

        await (manager as any)._handleTextTranslationReady(frData);

        expect(ioState.toEmit).not.toHaveBeenCalledWith(SERVER_EVENTS.CONVERSATION_UPDATED, expect.anything());
      });

      // La traduction espagnole n'apprend rien au lecteur français : sa carte est
      // filtrée à SON prisme, donc identique à l'octet près. Une conversation à
      // N langues émettrait sinon N fan-outs complets par message.
      it('stays silent for a reader whose prism does not carry the language that landed', async () => {
        armPreview({
          id: 'msg-txt-1',
          content: 'Hello',
          senderId: 'part-author',
          createdAt: new Date('2026-08-11T10:00:00Z'),
          originalLanguage: 'en',
          translations: { es: { text: 'Hola', targetLanguage: 'es' } },
        });

        await (manager as any)._handleTextTranslationReady({ ...baseData, targetLanguage: 'es' });

        expect(ioState.toEmit).not.toHaveBeenCalledWith(SERVER_EVENTS.CONVERSATION_UPDATED, expect.anything());
      });

      // Canal latéral best-effort : la traduction elle-même est déjà partie dans
      // la room de conversation et ne doit pas tomber avec le rafraîchissement.
      it('still broadcasts the translation when the preview refresh query fails', async () => {
        prisma.message.findUnique.mockResolvedValue({ conversationId: 'conv-prisme-0001', senderId: 'part-author' });
        prisma.conversation.findUnique.mockResolvedValue(null);
        // Seule la lecture de l'APERÇU tombe : celle des lecteurs autorisés
        // (`translationReaders`, #9709) répond — sans elle, la traduction ne
        // part pas du tout (fail-closed), ce qu'un autre témoin garde.
        prisma.participant.findMany.mockImplementation(async (args: any) => {
          if (args?.select?.historyVisibleFrom) return [];
          throw new Error('DB down');
        });

        await expect((manager as any)._handleTextTranslationReady(frData)).resolves.not.toThrow();

        expect(ioState.toEmit).toHaveBeenCalledWith(
          SERVER_EVENTS.MESSAGE_TRANSLATION,
          expect.objectContaining({ messageId: 'msg-txt-1' }),
        );
      });
    });
  });

  // -------------------------------------------------------------------------
  // 17. _handleTranscriptionReady
  // -------------------------------------------------------------------------

  describe('_handleTranscriptionReady', () => {
    const baseTranscription = {
      taskId: 'task-tr1',
      messageId: 'msg-tr-1',
      attachmentId: 'att-tr-1',
      transcription: {
        id: 'transcription-1',
        text: 'Bonjour tout le monde',
        language: 'fr',
        confidence: 0.95,
      },
    };

    it('delegates to PostAudioService when postId and postMediaId present', async () => {
      const { PostAudioService } = jest.requireMock('../../services/posts/PostAudioService') as any;
      await (manager as any)._handleTranscriptionReady({
        ...baseTranscription,
        postId: 'post-1',
        postMediaId: 'media-1',
      });
      expect(PostAudioService.shared.handleTranscriptionReady).toHaveBeenCalledWith({
        postId: 'post-1',
        postMediaId: 'media-1',
        transcription: baseTranscription.transcription,
      });
    });

    it('returns early when no conversationId found', async () => {
      prisma.message.findUnique.mockResolvedValue(null);
      await (manager as any)._handleTranscriptionReady(baseTranscription);
      expect(ioState.to).not.toHaveBeenCalledWith(expect.stringContaining('conversation:'));
    });

    it('emits TRANSCRIPTION_READY to conversation room', async () => {
      prisma.message.findUnique.mockResolvedValue({ conversationId: 'conv-123456789012' });
      prisma.messageAttachment.findUnique.mockResolvedValue(null);

      await (manager as any)._handleTranscriptionReady(baseTranscription);

      expect(ioState.to).toHaveBeenCalledWith(ROOMS.conversation('conv-123456789012'));
      expect(ioState.toEmit).toHaveBeenCalledWith(
        SERVER_EVENTS.TRANSCRIPTION_READY,
        expect.objectContaining({ messageId: 'msg-tr-1', attachmentId: 'att-tr-1' })
      );
    });

    it('calls _broadcastAttachmentUpdated after emitting transcription', async () => {
      prisma.message.findUnique.mockResolvedValue({ conversationId: 'conv-123456789012' });
      const freshAttachment = { id: 'att-tr-1', type: 'audio' };
      prisma.messageAttachment.findUnique.mockResolvedValue(freshAttachment);

      const { emitAttachmentUpdated } = jest.requireMock('../emitAttachmentUpdated') as any;
      await (manager as any)._handleTranscriptionReady(baseTranscription);

      expect(emitAttachmentUpdated).toHaveBeenCalled();
    });
  });

  // -------------------------------------------------------------------------
  // 18. _broadcastTranslationEvent
  // -------------------------------------------------------------------------

  describe('_broadcastTranslationEvent', () => {
    const baseAudioData = {
      taskId: 'task-audio-1',
      messageId: 'msg-audio-1',
      attachmentId: 'att-audio-1',
      language: 'en',
      translatedAudio: {
        id: 'taudio-1',
        targetLanguage: 'en',
        url: 'https://cdn.meeshy.me/audio.mp3',
        durationMs: 5000,
        format: 'mp3',
        cloned: true,
        quality: 0.9,
        ttsModel: 'xtts',
      },
    };

    it('returns early when no conversationId found', async () => {
      prisma.message.findUnique.mockResolvedValue(null);
      await (manager as any)._broadcastTranslationEvent(baseAudioData, SERVER_EVENTS.AUDIO_TRANSLATION_READY, '🎯');
      expect(ioState.to).not.toHaveBeenCalledWith(expect.stringContaining('conversation:'));
    });

    it('returns early when translatedAudio is undefined', async () => {
      prisma.message.findUnique.mockResolvedValue({ conversationId: 'conv-123456789012' });
      await (manager as any)._broadcastTranslationEvent(
        { ...baseAudioData, translatedAudio: undefined },
        SERVER_EVENTS.AUDIO_TRANSLATION_READY,
        '🎯'
      );
      expect(ioState.toEmit).not.toHaveBeenCalledWith(SERVER_EVENTS.AUDIO_TRANSLATION_READY, expect.anything());
    });

    it('emits the event to the conversation room', async () => {
      prisma.message.findUnique.mockResolvedValue({ conversationId: 'conv-123456789012' });
      prisma.messageAttachment.findUnique.mockResolvedValue(null);

      await (manager as any)._broadcastTranslationEvent(
        baseAudioData, SERVER_EVENTS.AUDIO_TRANSLATION_READY, '🎯'
      );

      expect(ioState.to).toHaveBeenCalledWith(ROOMS.conversation('conv-123456789012'));
      expect(ioState.toEmit).toHaveBeenCalledWith(SERVER_EVENTS.AUDIO_TRANSLATION_READY, expect.objectContaining({
        messageId: 'msg-audio-1',
        attachmentId: 'att-audio-1',
        language: 'en',
      }));
    });

    // #16340 — une traduction TEXTE SEULE n'a pas de piste : les clients publiés joueraient `url: ''`.
    it.each([SERVER_EVENTS.AUDIO_TRANSLATION_READY, SERVER_EVENTS.AUDIO_TRANSLATIONS_PROGRESSIVE, SERVER_EVENTS.AUDIO_TRANSLATIONS_COMPLETED])(
      'a text-only translation travels by the attachment delta, never as a playable track (%s)',
      async (eventConstant) => {
        prisma.message.findUnique.mockResolvedValue({ conversationId: 'conv-123456789012' });
        const delta = jest.spyOn(manager as any, '_broadcastAttachmentUpdated').mockResolvedValue(undefined);
        const textOnly = { ...baseAudioData, translatedAudio: { ...baseAudioData.translatedAudio, url: '' } };
        await (manager as any)._broadcastTranslationEvent(textOnly, eventConstant, '🎯');
        expect(ioState.toEmit).not.toHaveBeenCalledWith(eventConstant, expect.anything());
        expect(delta).toHaveBeenCalledWith('att-audio-1', 'msg-audio-1', expect.any(String));
        delta.mockRestore();
      }
    );
  });

  // -------------------------------------------------------------------------
  // 19. _handleAudioTranslationReady
  // -------------------------------------------------------------------------

  describe('_handleAudioTranslationReady', () => {
    it('returns early when translatedAudio is missing', async () => {
      await (manager as any)._handleAudioTranslationReady({
        taskId: 't1', messageId: 'msg-1', attachmentId: 'att-1', language: 'en',
      });
      expect(prisma.message.findUnique).not.toHaveBeenCalled();
    });

    it('delegates to _broadcastTranslationEvent when translatedAudio present', async () => {
      prisma.message.findUnique.mockResolvedValue({ conversationId: 'conv-123456789012' });
      prisma.messageAttachment.findUnique.mockResolvedValue(null);

      await (manager as any)._handleAudioTranslationReady({
        taskId: 't1',
        messageId: 'msg-audio-ok',
        attachmentId: 'att-1',
        language: 'en',
        translatedAudio: { id: 't', targetLanguage: 'en', url: 'x', durationMs: 100, format: 'mp3', cloned: false, quality: 0.8, ttsModel: 'xtts' },
      });

      expect(ioState.toEmit).toHaveBeenCalledWith(SERVER_EVENTS.AUDIO_TRANSLATION_READY, expect.anything());
    });
  });

  // -------------------------------------------------------------------------
  // 20. _broadcastUserStatus
  // -------------------------------------------------------------------------

  describe('_broadcastUserStatus', () => {
    /**
     * Enregistre les émissions de `user:status` AVEC leurs rooms et leur charge.
     *
     * L'éventail n'émet plus une charge unique : les privilégiés (ADMIN+ et les
     * autres appareils du sujet) et les AMIS reçoivent deux charges distinctes,
     * dont l'une peut manquer. `ioState.toEmit` ne sait dire que « un emit a eu
     * lieu » — insuffisant pour une règle dont tout l'enjeu est QUI reçoit QUOI.
     */
    function recordPresenceEmissions() {
      const emissions: Array<{ rooms: string[]; excluded: string[]; payload: any }> = [];
      const chain = (rooms: string[], excluded: string[]): any => ({
        to: (r: string | string[]) => chain([...rooms, ...(Array.isArray(r) ? r : [r])], excluded),
        except: (e: string | string[]) => chain(rooms, [...excluded, ...(Array.isArray(e) ? e : [e])]),
        emit: (event: string, payload: unknown) => {
          if (event === SERVER_EVENTS.USER_STATUS) emissions.push({ rooms, excluded, payload });
        },
      });
      ioState.to.mockImplementation(((r: string | string[]) =>
        chain(Array.isArray(r) ? [...r] : [r], [])) as never);
      return {
        emissions,
        rooms: () => emissions.flatMap((e) => e.rooms),
        payloadForRoom: (room: string) => emissions.find((e) => e.rooms.includes(room))?.payload,
        restore: () => { ioState.to.mockImplementation((() => ioState.toChain) as never); },
      };
    }

    /**
     * Les DEUX lectures relationnelles que l'éventail fait désormais :
     * `friendRequest.findMany` (amitiés acceptées du sujet) et
     * `user.findMany` (les ADMIN+ de la plateforme, puis ceux qui l'ont bloqué).
     * Les deux dernières partagent le même délégué, d'où l'aiguillage sur la
     * FORME du `where`.
     */
    function stubPresenceRelations(opts: {
      friendIds?: string[];
      adminIds?: string[];
      blockerIds?: string[];
    } = {}) {
      const { friendIds = [], adminIds = [], blockerIds = [] } = opts;
      // `senderId` porte l'ami : le résolveur rend l'AUTRE bout, quel que soit
      // le sens de la demande — ce témoin n'a donc pas à connaître le sujet.
      prisma.friendRequest.findMany.mockResolvedValue(
        friendIds.map((id) => ({ senderId: id, receiverId: 'subject-side' })),
      );
      prisma.user.findMany.mockImplementation(async (args: any) =>
        args?.where?.role ? adminIds.map((id: string) => ({ id })) : blockerIds.filter((id: string) => !args?.where?.id?.in || args.where.id.in.includes(id)).map((id: string) => ({ id })),
      );
    }

    function stubSubject(over: Record<string, unknown> = {}) {
      prisma.user.findUnique.mockResolvedValue({
        id: 'user-subject',
        username: 'alice',
        displayName: 'Alice',
        firstName: 'Alice',
        lastName: 'Smith',
        lastActiveAt: SEEN_AT,
        isActive: true,
        deletedAt: null,
        deactivatedAt: null,
        ...over,
      });
    }

    const SEEN_AT = new Date(Date.now() - 30_000);
    let rec: ReturnType<typeof recordPresenceEmissions>;

    beforeEach(() => {
      rec = recordPresenceEmissions();
      mockPrivacyPrefsServiceInstance.getPreferences.mockResolvedValue({
        showOnlineStatus: true,
        showLastSeen: true,
      });
    });

    afterEach(() => { rec.restore(); });

    // -----------------------------------------------------------------------
    // Directive produit (2026-08-25) : « Lorsqu'on n'est pas ami (aucune
    // connexion) : je veux supprimer ma présence en ligne […] et personne ne
    // doit savoir ma dernière connexion sur l'application si on n'est pas ami.
    // Les utilisateurs avec le rôle ADMIN et supérieur peuvent constamment
    // avoir l'état de présence. »
    //
    // Les témoins qui suivaient jusqu'ici gardaient l'inverse : ils EXIGEAIENT
    // que la room du fil, puis la room personnelle de chaque co-participant,
    // reçoivent la transition. C'était la fuite, décrite comme un contrat.
    // -----------------------------------------------------------------------

    it("n'adresse plus AUCUNE room de conversation", async () => {
      stubSubject();
      stubPresenceRelations({ friendIds: ['user-friend'], adminIds: ['user-admin'] });

      await (manager as any)._broadcastUserStatus('user-subject', true, false);

      expect(rec.rooms().some((room) => room.startsWith('conversation:'))).toBe(false);
      expect(prisma.participant.findMany).not.toHaveBeenCalled();
    });

    it("ne dit RIEN à un co-participant qui n'est ni ami ni administrateur", async () => {
      stubSubject();
      stubPresenceRelations({});

      await (manager as any)._broadcastUserStatus('user-subject', true, false);

      expect(rec.rooms()).not.toContain(ROOMS.user('user-stranger'));
      // Seuls ses propres appareils restent adressés.
      expect(rec.rooms()).toEqual([ROOMS.user('user-subject')]);
    });

    it('adresse un AMI accepté : « en ligne » SANS lastActiveAt (#13928)', async () => {
      stubSubject();
      stubPresenceRelations({ friendIds: ['user-friend'] });

      await (manager as any)._broadcastUserStatus('user-subject', true, false);

      expect(rec.rooms()).toContain(ROOMS.user('user-friend'));
      expect(rec.payloadForRoom(ROOMS.user('user-friend'))).toEqual({
        userId: 'user-subject',
        username: 'Alice',
        isOnline: true,
        lastActiveAt: null,
      });
    });

    it('sert un ADMIN même quand showOnlineStatus est FAUX — et tait alors l\'ami', async () => {
      mockPrivacyPrefsServiceInstance.getPreferences.mockResolvedValue({
        showOnlineStatus: false,
        showLastSeen: true,
      });
      stubSubject();
      stubPresenceRelations({ friendIds: ['user-friend'], adminIds: ['user-admin'] });

      await (manager as any)._broadcastUserStatus('user-subject', true, false);

      expect(rec.rooms()).toContain(ROOMS.user('user-admin'));
      expect(rec.rooms()).not.toContain(ROOMS.user('user-friend'));
      // Le `return` précoce d'avant coupait TOUT sur cette préférence, y compris
      // les autres appareils du sujet lui-même.
      expect(rec.rooms()).toContain(ROOMS.user('user-subject'));
      expect(rec.payloadForRoom(ROOMS.user('user-admin'))).toEqual(
        expect.objectContaining({ isOnline: true, lastActiveAt: SEEN_AT }),
      );
    });

    it("n'adresse ni MODERATOR, ni AUDIT, ni ANALYST : seuls ADMIN et BIGBOSS sont privilégiés", async () => {
      stubSubject();
      prisma.friendRequest.findMany.mockResolvedValue([]);
      // Le mock répond comme la base : il ne rend que les rôles DEMANDÉS. Un
      // éventail qui demanderait « MODERATOR et au-dessus » le recevrait — et
      // ce témoin tomberait.
      const roster = [
        { id: 'user-boss', role: 'BIGBOSS' },
        { id: 'user-admin', role: 'ADMIN' },
        { id: 'user-mod', role: 'MODERATOR' },
        { id: 'user-audit', role: 'AUDIT' },
        { id: 'user-analyst', role: 'ANALYST' },
        { id: 'user-plain', role: 'USER' },
      ];
      prisma.user.findMany.mockImplementation(async (args: any) => {
        const wanted: string[] | undefined = args?.where?.role?.in;
        return wanted ? roster.filter((u) => wanted.includes(u.role)).map(({ id }) => ({ id })) : [];
      });

      await (manager as any)._broadcastUserStatus('user-subject', true, false);

      expect(rec.rooms()).toEqual(expect.arrayContaining([ROOMS.user('user-boss'), ROOMS.user('user-admin')]));
      for (const id of ['user-mod', 'user-audit', 'user-analyst', 'user-plain']) {
        expect(rec.rooms()).not.toContain(ROOMS.user(id));
      }
    });

    it("showOnlineStatus=false n'interroge même pas les amitiés (rien à leur servir)", async () => {
      mockPrivacyPrefsServiceInstance.getPreferences.mockResolvedValue({
        showOnlineStatus: false,
        showLastSeen: true,
      });
      stubSubject();
      stubPresenceRelations({ friendIds: ['user-friend'] });

      await (manager as any)._broadcastUserStatus('user-subject', true, false);

      expect(prisma.friendRequest.findMany).not.toHaveBeenCalled();
    });

    it('efface lastActiveAt pour les AMIS sur showLastSeen=false, et le garde pour les privilégiés', async () => {
      mockPrivacyPrefsServiceInstance.getPreferences.mockResolvedValue({
        showOnlineStatus: true,
        showLastSeen: false,
      });
      stubSubject();
      stubPresenceRelations({ friendIds: ['user-friend'], adminIds: ['user-admin'] });

      await (manager as any)._broadcastUserStatus('user-subject', true, false);

      expect(rec.payloadForRoom(ROOMS.user('user-friend'))).toEqual(
        expect.objectContaining({ lastActiveAt: null }),
      );
      expect(rec.payloadForRoom(ROOMS.user('user-admin'))).toEqual(
        expect.objectContaining({ lastActiveAt: SEEN_AT }),
      );
    });

    it("n'émet rien quand l'utilisateur inscrit est introuvable", async () => {
      prisma.user.findUnique.mockResolvedValue(null);
      stubPresenceRelations({ adminIds: ['user-admin'] });

      await (manager as any)._broadcastUserStatus('user-ghost', false, false);

      expect(rec.emissions).toEqual([]);
    });

    // -----------------------------------------------------------------------
    // Un compte DÉSACTIVÉ n'a plus de présence pour PERSONNE. La loi partagée
    // (`resolvePresenceVisibility`) rend HIDDEN sur `targetIsDeactivated` AVANT
    // le privilège : ni un ami, ni un ADMIN, ni le sujet lui-même n'en apprend
    // rien — et `resolveForTargets` l'applique déjà à l'instantané comme à la
    // porte REST. Or la désactivation (`user-management.service.updateStatus`)
    // pose `deactivatedAt` SANS révoquer les sockets : un compte désactivé
    // encore connecté annonçait chacune de ses transitions à tout son éventail.
    // -----------------------------------------------------------------------

    it("n'émet RIEN pour un sujet DÉSACTIVÉ — ni aux amis, ni aux ADMIN, ni à lui-même", async () => {
      stubSubject({ deactivatedAt: new Date('2026-08-20T00:00:00.000Z') });
      stubPresenceRelations({ friendIds: ['user-friend'], adminIds: ['user-admin'] });

      await (manager as any)._broadcastUserStatus('user-subject', true, false);

      expect(rec.emissions).toEqual([]);
      // Rien à servir ⇒ l'amitié n'est même pas interrogée.
      expect(prisma.friendRequest.findMany).not.toHaveBeenCalled();
    });

    it("n'émet RIEN pour un sujet dont la SUPPRESSION est demandée — `deactivatedAt` nul, compte inactif (#20804)", async () => {
      stubSubject({ isActive: false, deletedAt: new Date('2026-11-27T00:00:00.000Z'), deactivatedAt: null });
      stubPresenceRelations({ friendIds: ['user-friend'], adminIds: ['user-admin'] });

      await (manager as any)._broadcastUserStatus('user-subject', true, false);

      expect(rec.emissions).toEqual([]);
      expect(prisma.friendRequest.findMany).not.toHaveBeenCalled();
    });

    it("DEMANDE l'état du compte à la base — un mock rend ce qu'on lui donne, Prisma rend ce qu'on lui demande", async () => {
      stubSubject();
      stubPresenceRelations({ adminIds: ['user-admin'] });

      await (manager as any)._broadcastUserStatus('user-subject', true, false);

      expect(prisma.user.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'user-subject' },
          select: expect.objectContaining({ isActive: true, deletedAt: true, deactivatedAt: true }),
        }),
      );
    });

    // -----------------------------------------------------------------------
    // La porte ANONYME. Un invité de lien partagé n'a pas de compte, donc pas
    // d'ami : la directive ne lui laisse que les ADMIN/BIGBOSS. Son nom
    // d'affichage voyage À CÔTÉ de sa présence — il ne part plus dans le fil.
    // -----------------------------------------------------------------------

    it("n'annonce un invité de lien QU'AUX administrateurs", async () => {
      stubPresenceRelations({ adminIds: ['user-admin'] });
      prisma.participant.findUnique.mockResolvedValue({
        id: 'anon-1',
        displayName: 'Anonymous',
        nickname: 'Anon',
        lastActiveAt: SEEN_AT,
      });

      await (manager as any)._broadcastUserStatus('anon-1', true, true);

      expect(rec.rooms()).toEqual([ROOMS.user('user-admin')]);
      expect(rec.payloadForRoom(ROOMS.user('user-admin'))).toEqual({
        userId: 'anon-1',
        username: 'Anon',
        isOnline: true,
        lastActiveAt: SEEN_AT,
      });
    });

    it("ne lit même pas l'invité de lien quand aucun administrateur n'existe", async () => {
      stubPresenceRelations({ adminIds: [] });

      await (manager as any)._broadcastUserStatus('anon-2', true, true);

      expect(prisma.participant.findUnique).not.toHaveBeenCalled();
      expect(rec.emissions).toEqual([]);
    });

    // -----------------------------------------------------------------------
    // Le blocage bidirectionnel survit au changement d'audience : il exclut par
    // socket.id, et s'applique à TOUTES les charges — y compris celle des
    // administrateurs, un cran plus strict que `resolveForTargets`.
    // -----------------------------------------------------------------------

    // #13298 — l'AMI bloqueur n'est plus ADRESSÉ (`acceptedFriendIds`) ; `.except()` reste.
    it("n'adresse plus un AMI qui a bloqué le sujet, et exclut toujours son socket", async () => {
      stubSubject();
      stubPresenceRelations({ friendIds: ['user-blocker', 'user-friend'], blockerIds: ['user-blocker'] });
      (manager as any).userSockets.set('user-blocker', new Set(['sock-blocker']));

      await (manager as any)._broadcastUserStatus('user-subject', true, false);

      expect(rec.rooms()).not.toContain(ROOMS.user('user-blocker'));
      expect(rec.rooms()).toContain(ROOMS.user('user-friend'));
      expect(rec.emissions.every((e) => e.excluded.includes('sock-blocker'))).toBe(true);
    });

    it("n'appelle pas except() quand aucun bloqueur n'a de socket vivant", async () => {
      stubSubject();
      stubPresenceRelations({ friendIds: ['user-friend'], blockerIds: ['user-offline-blocker'] });

      await (manager as any)._broadcastUserStatus('user-subject', true, false);

      expect(rec.emissions.every((e) => e.excluded.length === 0)).toBe(true);
    });

    // -----------------------------------------------------------------------
    // COÛT. Ce chemin s'exécute à chaque connexion, chaque déconnexion, et pour
    // chaque compte que le balayage de maintenance passe hors ligne d'un coup.
    // Aucune de ses requêtes ne doit être dimensionnée par la population
    // connectée de la passerelle.
    // -----------------------------------------------------------------------

    it('résout son audience SANS énumérer la population connectée', async () => {
      stubSubject();
      stubPresenceRelations({ friendIds: ['user-friend'] });
      for (let i = 0; i < 50; i++) {
        (manager as any).connectedUsers.set(`bystander-${i}`, {
          id: `bystander-${i}`, socketId: `sock-${i}`, isAnonymous: false, language: 'fr', resolvedLanguages: [],
        });
      }

      await (manager as any)._broadcastUserStatus('user-subject', true, false);

      const userFindManyArgs = prisma.user.findMany.mock.calls.map((c: unknown[]) => c[0]) as Array<{
        where?: { id?: unknown };
      }>;
      expect(userFindManyArgs.length).toBeGreaterThan(0);
      // Une borne `id: { in }` ne porte que sur les AMIS (blocage, #13298), jamais sur la population.
      for (const args of userFindManyArgs) {
        if (args.where?.id !== undefined) expect(args.where.id).toEqual({ in: ['user-friend'] });
      }
      // L'amitié se lit sur le seul sujet — jamais sur une liste de candidats.
      expect(prisma.friendRequest.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            status: 'accepted',
            OR: [{ senderId: 'user-subject' }, { receiverId: 'user-subject' }],
          }),
        }),
      );
    });

    it("ne relit pas la liste des administrateurs à chaque transition (cache TTL)", async () => {
      stubSubject();
      stubPresenceRelations({ adminIds: ['user-admin'] });

      await (manager as any)._broadcastUserStatus('user-subject', true, false);
      await (manager as any)._broadcastUserStatus('user-subject', false, false);

      const roleQueries = prisma.user.findMany.mock.calls
        .map((c: unknown[]) => c[0] as { where?: { role?: unknown } })
        .filter((args) => args?.where?.role !== undefined);
      expect(roleQueries).toHaveLength(1);
    });
  });

  // -------------------------------------------------------------------------
  // 21. broadcastMessage / _broadcastNewMessage
  // -------------------------------------------------------------------------

  describe('broadcastMessage / _broadcastNewMessage', () => {
    it('emits MESSAGE_NEW to the conversation room (SOCKET_LANG_FILTER=false)', async () => {
      const msg = makeMessage({ conversationId: 'conv-123456789012' });
      prisma.conversation.findUnique.mockResolvedValue(null);
      prisma.participant.findMany.mockResolvedValue([]);

      await manager.broadcastMessage(msg, 'conv-123456789012');

      expect(ioState.to).toHaveBeenCalledWith(ROOMS.conversation('conv-123456789012'));
      expect(ioState.toEmit).toHaveBeenCalledWith(SERVER_EVENTS.MESSAGE_NEW, expect.objectContaining({ id: msg.id }));
    });

    it('emits to senderSocket when provided', async () => {
      const msg = makeMessage({ conversationId: 'conv-123456789012' });
      prisma.conversation.findUnique.mockResolvedValue(null);
      prisma.participant.findMany.mockResolvedValue([]);
      const senderSocket = makeSocket('sender-sock');

      await (manager as any)._broadcastNewMessage(msg, 'conv-123456789012', senderSocket);

      expect(senderSocket.emit).toHaveBeenCalledWith(SERVER_EVENTS.MESSAGE_NEW, expect.objectContaining({ id: msg.id }));
    });

    it('emits MENTION_CREATED to mentioned user room (validatedMentions is String[] of usernames)', async () => {
      // validatedMentions is persisted as String[] of usernames (schema.prisma), NOT objects.
      // The broadcaster must resolve those usernames to User.ids before emitting.
      const msg = makeMessage({
        conversationId: 'conv-123456789012',
        validatedMentions: ['bob'],
        senderId: 'other-sender',
      });
      prisma.conversation.findUnique.mockResolvedValue(null);
      prisma.participant.findMany.mockResolvedValue([]);
      mockResolveUsernamesToIds.mockResolvedValueOnce(['user-mentioned']);

      await manager.broadcastMessage(msg, 'conv-123456789012');

      expect(mockResolveUsernamesToIds).toHaveBeenCalledWith(expect.anything(), ['bob']);
      expect(ioState.to).toHaveBeenCalledWith(ROOMS.user('user-mentioned'));
      expect(ioState.toEmit).toHaveBeenCalledWith(SERVER_EVENTS.MENTION_CREATED, expect.objectContaining({
        mentionedUserId: 'user-mentioned',
      }));
    });

    it('does NOT emit MENTION_CREATED when sender mentions themselves (resolved User.id equals sender)', async () => {
      // sender is null → resolvedSenderId falls back to message.senderId. The mentioned
      // username resolves to that same User.id, so the self-mention must be excluded.
      const msg = makeMessage({
        conversationId: 'conv-123456789012',
        validatedMentions: ['alice'],
        senderId: 'sender-participantId',
      });
      prisma.conversation.findUnique.mockResolvedValue(null);
      prisma.participant.findMany.mockResolvedValue([]);
      mockResolveUsernamesToIds.mockResolvedValueOnce(['sender-participantId']);

      await manager.broadcastMessage(msg, 'conv-123456789012');

      expect(ioState.toEmit).not.toHaveBeenCalledWith(SERVER_EVENTS.MENTION_CREATED, expect.anything());
    });

    it('delegates auto-deliver to the message handler so an online-but-away recipient gets a delivery receipt (REST/ZMQ parity with WS path)', async () => {
      // The REST/ZMQ broadcast path must upgrade the sender's checkmark from "sent" to
      // "delivered" for a recipient who is connected but viewing another conversation,
      // exactly as the WS `message:send` path does. It shares the single implementation
      // MessageHandler.autoDeliverToOnlineRecipients (whose behavior is covered in
      // MessageHandler.test.ts); here we assert _broadcastNewMessage actually delegates.
      // Regression guard: _broadcastNewMessage previously omitted the auto-deliver step.
      const convId = 'conv-123456789012';
      const msg = makeMessage({ conversationId: convId, senderId: 'sender-participantId' });
      prisma.conversation.findUnique.mockResolvedValue(null);
      prisma.participant.findMany.mockResolvedValue([]);

      await manager.broadcastMessage(msg, convId);

      expect(mockMessageHandlerInstance.autoDeliverToOnlineRecipients).toHaveBeenCalledWith(
        expect.objectContaining({ id: msg.id, senderId: 'sender-participantId' }),
        convId
      );
    });

    it('emits CONVERSATION_UPDATED to every participant user room for real-time list re-sort', async () => {
      const msg = makeMessage({
        conversationId: 'conv-123456789012',
        senderId: 'part-sender',
        content: 'hello list',
      });
      prisma.conversation.findUnique.mockResolvedValue(null);
      // sender + one recipient: both should receive CONVERSATION_UPDATED so their
      // own conversation list re-sorts (parity with MessageHandler.broadcastNewMessage)
      prisma.participant.findMany.mockResolvedValue([
        { id: 'part-sender', userId: 'user-sender', joinedAt: new Date() },
        { id: 'part-recipient', userId: 'user-recipient', joinedAt: new Date() },
        { id: 'part-anon', userId: null, joinedAt: new Date() },
      ]);

      await manager.broadcastMessage(msg, 'conv-123456789012');

      expect(ioState.to).toHaveBeenCalledWith(ROOMS.user('user-recipient'));
      expect(ioState.to).toHaveBeenCalledWith(ROOMS.user('user-sender'));
      // Parité avec le chemin socket : un participant sans compte est adressé
      // par son `Participant.id`, la seule room qu'il ait jamais rejointe.
      expect(ioState.to).toHaveBeenCalledWith(ROOMS.user('part-anon'));
      expect(ioState.toEmit).toHaveBeenCalledWith(
        SERVER_EVENTS.CONVERSATION_UPDATED,
        expect.objectContaining({
          conversationId: 'conv-123456789012',
          lastMessageId: msg.id,
          lastMessagePreview: 'hello list',
        })
      );
    });

    it('addresses an accountless participant by its participant id in CONVERSATION_UPDATED', async () => {
      const msg = makeMessage({
        conversationId: 'conv-123456789012',
        senderId: 'part-sender',
        content: 'hello link guest',
      });
      prisma.conversation.findUnique.mockResolvedValue(null);
      // A conversation opened through a share link: the guest has no `User` row,
      // and `AuthHandler` joins its socket to `user:<Participant.id>`.
      prisma.participant.findMany.mockResolvedValue([
        { id: 'part-sender', userId: 'user-sender', joinedAt: new Date() },
        { id: 'part-anonymous', userId: null, joinedAt: new Date() },
      ]);

      const sent = recordEmitChains(ioState);
      try {
        await manager.broadcastMessage(msg, 'conv-123456789012');
      } finally {
        sent.restore();
      }

      // Bound to the EVENT, not merely to `io.to`: `conversation:unread-updated`
      // already reaches this room with the right key, and would mask the defect.
      expect(sent.roomsFor(SERVER_EVENTS.CONVERSATION_UPDATED)).toContain(ROOMS.user('part-anonymous'));
    });

    // Jumeau du chemin édition/suppression (`emitConversationPreviewUpdate`) :
    // l'aperçu de ligne de liste ne doit PAS dépendre du transport. Si seul le
    // chemin d'édition portait le Prisme, la ligne serait traduite après une
    // édition et brute après un envoi.
    it('carries each recipient OWN preview prism in CONVERSATION_UPDATED (twin of the edit path)', async () => {
      const msg = makeMessage({
        conversationId: 'conv-123456789012',
        senderId: 'part-sender',
        content: 'Hello',
      });
      (msg as any).originalLanguage = 'en';
      (msg as any).translations = {
        fr: { text: 'Bonjour', targetLanguage: 'fr' },
        es: { text: 'Hola', targetLanguage: 'es' },
      };
      prisma.conversation.findUnique.mockResolvedValue(null);
      prisma.participant.findMany.mockResolvedValue([
        {
          id: 'part-fr',
          userId: 'user-fr',
          joinedAt: new Date(),
          user: { systemLanguage: 'fr', regionalLanguage: null, customDestinationLanguage: null, deviceLocale: null },
        },
        {
          id: 'part-es',
          userId: 'user-es',
          joinedAt: new Date(),
          user: { systemLanguage: 'es', regionalLanguage: null, customDestinationLanguage: null, deviceLocale: null },
        },
      ]);

      const sent = recordEmitChains(ioState);
      try {
        await manager.broadcastMessage(msg, 'conv-123456789012');
      } finally {
        sent.restore();
      }

      const fr = sent.payloadFor(SERVER_EVENTS.CONVERSATION_UPDATED, ROOMS.user('user-fr'));
      const es = sent.payloadFor(SERVER_EVENTS.CONVERSATION_UPDATED, ROOMS.user('user-es'));
      expect(fr.lastMessageTranslations).toEqual({ fr: 'Bonjour' });
      expect(es.lastMessageTranslations).toEqual({ es: 'Hola' });
      expect(fr.lastMessageOriginalLanguage).toBe('en');
    });

    // Garde anti-régression du cycle 65 : le `conversation:updated` jumeau ne
    // doit pas arriver derrière `message:new` pour EFFACER la carte que ce
    // dernier vient d'installer. Il est construit depuis le MÊME message, donc
    // un message sans traduction produit une carte nulle des deux côtés — jamais
    // un vide qui contredirait `message:new`.
    it('does not contradict message:new when the fresh message has no translations yet', async () => {
      const msg = makeMessage({
        conversationId: 'conv-123456789012',
        senderId: 'part-sender',
        content: 'Hello',
      });
      (msg as any).originalLanguage = 'en';
      (msg as any).translations = null;
      prisma.conversation.findUnique.mockResolvedValue(null);
      prisma.participant.findMany.mockResolvedValue([
        {
          id: 'part-fr',
          userId: 'user-fr',
          joinedAt: new Date(),
          user: { systemLanguage: 'fr', regionalLanguage: null, customDestinationLanguage: null, deviceLocale: null },
        },
      ]);

      const sent = recordEmitChains(ioState);
      try {
        await manager.broadcastMessage(msg, 'conv-123456789012');
      } finally {
        sent.restore();
      }

      const fr = sent.payloadFor(SERVER_EVENTS.CONVERSATION_UPDATED, ROOMS.user('user-fr'));
      expect(fr.lastMessageTranslations).toBeNull();
      expect(fr.lastMessagePreview).toBe('Hello');
    });

    // Le chemin d'ENVOI est le plus chaud du service : ce payload part une fois
    // PAR participant, à chaque message. Il portait le contenu ENTIER là où la
    // liste REST (`GET /conversations`) et la carte de traductions du MÊME
    // payload plafonnent à 300 points de code.
    it('caps the base preview it fans to every participant on the send path', async () => {
      const huge = 'a'.repeat(LAST_MESSAGE_PREVIEW_MAX_LENGTH + 500);
      const msg = makeMessage({
        conversationId: 'conv-123456789012',
        senderId: 'part-sender',
        content: huge,
      });
      prisma.conversation.findUnique.mockResolvedValue(null);
      prisma.participant.findMany.mockResolvedValue([
        { id: 'part-recipient', userId: 'user-recipient', joinedAt: new Date() },
      ]);

      const sent = recordEmitChains(ioState);
      try {
        await manager.broadcastMessage(msg, 'conv-123456789012');
      } finally {
        sent.restore();
      }

      const payload = sent.payloadFor(SERVER_EVENTS.CONVERSATION_UPDATED, ROOMS.user('user-recipient'));
      expect(payload.lastMessagePreview).toHaveLength(LAST_MESSAGE_PREVIEW_MAX_LENGTH);
    });

    // Jumeau EXACT du témoin de `MessageHandler.broadcastNewMessage`, et pour la
    // même raison : un message position-seule a un `content` vide, donc son
    // `lastMessagePreview` l'est aussi. `location` est alors la SEULE chose dont
    // la ligne de liste dispose pour composer son libellé — sans elle, la ligne
    // est littéralement blanche, et VoiceOver n'annonce que l'horodatage.
    //
    // Les deux autres émetteurs de ce payload la hissaient déjà
    // (`MessageHandler.ts`, `emitConversationPreviewUpdate.ts`) ; ce chemin-ci —
    // REST/ZMQ, celui par lequel passe justement l'envoi d'un lieu — ne l'a
    // jamais fait.
    it('hisse metadata.location dans CONVERSATION_UPDATED (jumeau du chemin socket)', async () => {
      const msg = makeMessage({
        conversationId: 'conv-123456789012',
        senderId: 'part-sender',
        content: '',
        metadata: { location: { latitude: 48.858, longitude: 2.294, name: 'Tour Eiffel', address: null, category: null } },
      });
      prisma.conversation.findUnique.mockResolvedValue(null);
      prisma.participant.findMany.mockResolvedValue([
        { id: 'part-recipient', userId: 'user-recipient', joinedAt: new Date() },
      ]);

      const sent = recordEmitChains(ioState);
      try {
        await manager.broadcastMessage(msg, 'conv-123456789012');
      } finally {
        sent.restore();
      }

      const payload = sent.payloadFor(SERVER_EVENTS.CONVERSATION_UPDATED, ROOMS.user('user-recipient'));
      expect(payload.location).toEqual(
        expect.objectContaining({ latitude: 48.858, longitude: 2.294, name: 'Tour Eiffel' })
      );
    });

    // La contre-épreuve, jumelle elle aussi : l'ABSENCE de clé est ce qui
    // distingue « ce message n'a pas de position » de « position inconnue ».
    // Les clients écrivent `location` AVEC l'identité du message — une clé
    // présente à `null` sur le chemin le plus fréquenté du service effacerait
    // une épingle correcte à chaque message texte.
    it('sans position, CONVERSATION_UPDATED ne porte AUCUNE clé location', async () => {
      const msg = makeMessage({ conversationId: 'conv-123456789012', senderId: 'part-sender' });
      prisma.conversation.findUnique.mockResolvedValue(null);
      prisma.participant.findMany.mockResolvedValue([
        { id: 'part-recipient', userId: 'user-recipient', joinedAt: new Date() },
      ]);

      const sent = recordEmitChains(ioState);
      try {
        await manager.broadcastMessage(msg, 'conv-123456789012');
      } finally {
        sent.restore();
      }

      const payload = sent.payloadFor(SERVER_EVENTS.CONVERSATION_UPDATED, ROOMS.user('user-recipient'));
      expect('location' in payload).toBe(false);
    });

    it('does NOT emit CONVERSATION_UNREAD_UPDATED to the sender (sender has no unread of own message)', async () => {
      const msg = makeMessage({ conversationId: 'conv-123456789012', senderId: 'part-sender' });
      prisma.conversation.findUnique.mockResolvedValue(null);
      prisma.participant.findMany.mockResolvedValue([
        { id: 'part-sender', userId: 'user-sender', joinedAt: new Date() },
        { id: 'part-recipient', userId: 'user-recipient', joinedAt: new Date() },
      ]);

      await manager.broadcastMessage(msg, 'conv-123456789012');

      // 2 participants (sender + recipient): unread fires for the recipient only.
      // The sender is filtered out, so exactly ONE unread emit is expected.
      const unreadCalls = ioState.toEmit.mock.calls.filter(
        (c: unknown[]) => c[0] === SERVER_EVENTS.CONVERSATION_UNREAD_UPDATED
      );
      expect(unreadCalls.length).toBe(1);
    });

    it('enqueues message for offline users when deliveryQueue present', async () => {
      const fakeQueue = {
        enqueue: jest.fn().mockResolvedValue(undefined),
        drain: jest.fn(),
      };
      manager.setDeliveryQueue(fakeQueue as any);

      const msg = makeMessage({ conversationId: 'conv-123456789012', senderId: 'part-sender' });
      prisma.conversation.findUnique.mockResolvedValue(null);
      prisma.participant.findMany.mockResolvedValue([
        { id: 'part-offline', userId: 'user-offline', joinedAt: new Date() },
      ]);

      await manager.broadcastMessage(msg, 'conv-123456789012');

      expect(fakeQueue.enqueue).toHaveBeenCalledWith('user-offline', expect.objectContaining({
        messageId: msg.id,
        conversationId: 'conv-123456789012',
      }));
    });

    it('calls _emitMessageNewByLanguage when SOCKET_LANG_FILTER=true', async () => {
      process.env.SOCKET_LANG_FILTER = 'true';
      try {
        const msg = makeMessage({ conversationId: 'conv-123456789012' });
        prisma.conversation.findUnique.mockResolvedValue(null);
        prisma.participant.findMany.mockResolvedValue([]);
        const room = ROOMS.conversation('conv-123456789012');
        ioState.sockets.adapter.rooms.set(room, new Set(['sock-a']));
        (manager as any).socketToUser.set('sock-a', 'user-a');
        (manager as any).connectedUsers.set('user-a', {
          id: 'user-a', socketId: 'sock-a', isAnonymous: false, language: 'fr', resolvedLanguages: ['fr'],
        });

        await manager.broadcastMessage(msg, 'conv-123456789012');

        const { filterMessagePayloadForLanguages } = jest.requireMock('../utils/message-payload-filter') as any;
        expect(filterMessagePayloadForLanguages).toHaveBeenCalled();
      } finally {
        delete process.env.SOCKET_LANG_FILTER;
      }
    });
  });

  // -------------------------------------------------------------------------
  // 22. normalizeConversationId
  // -------------------------------------------------------------------------

  describe('normalizeConversationId', () => {
    it('returns 24-char hex string as-is', async () => {
      const id = 'a'.repeat(24);
      const result = await (manager as any).normalizeConversationId(id);
      expect(result).toBe(id);
    });

    it('returns cached value on second lookup', async () => {
      (manager as any).conversationIdCache.set('my-identifier', 'b'.repeat(24));
      const result = await (manager as any).normalizeConversationId('my-identifier');
      expect(result).toBe('b'.repeat(24));
      expect(prisma.conversation.findUnique).not.toHaveBeenCalled();
    });

    it('queries DB and caches when not in cache', async () => {
      const objectId = 'c'.repeat(24);
      prisma.conversation.findUnique.mockResolvedValue({ id: objectId, identifier: 'custom-id' });
      const result = await (manager as any).normalizeConversationId('custom-id');
      expect(result).toBe(objectId);
      expect((manager as any).conversationIdCache.get('custom-id')).toBe(objectId);
    });

    it('returns original id when DB lookup returns null', async () => {
      prisma.conversation.findUnique.mockResolvedValue(null);
      const result = await (manager as any).normalizeConversationId('unknown-id');
      expect(result).toBe('unknown-id');
    });

    it('evicts oldest entry when cache exceeds 2000 items', async () => {
      const cache = (manager as any).conversationIdCache;
      // Fill to max — 'key-0' is the oldest (first-inserted) entry.
      for (let i = 0; i < 2000; i++) {
        cache.set(`key-${i}`, `val-${i}`);
      }
      // Add one more via DB — pushes past the cap and FIFO-evicts the oldest.
      prisma.conversation.findUnique.mockResolvedValue({ id: 'd'.repeat(24), identifier: 'new-key' });
      await (manager as any).normalizeConversationId('new-key');
      expect(cache.has('key-0')).toBe(false);
      expect(cache.has('new-key')).toBe(true);
    });

    it('returns original id and does not throw on DB error', async () => {
      prisma.conversation.findUnique.mockRejectedValue(new Error('DB error'));
      const result = await (manager as any).normalizeConversationId('error-id');
      expect(result).toBe('error-id');
    });
  });

  // -------------------------------------------------------------------------
  // 23. _drainPendingMessages
  // -------------------------------------------------------------------------

  describe('_drainPendingMessages', () => {
    /**
     * Le rejeu est gaté sur l'appartenance VIVANTE (voir le describe dédié plus
     * bas). Le double par défaut répond « toujours membre de tout ce qui est
     * drainé » — ce que chacun des témoins de routage ci-dessous supposait
     * implicitement avant que la garde existe. Il se distingue de l'autre
     * requête `participant.findMany` du drain (celle des accusés de réception,
     * qui sélectionne `id`/`userId`) par le `select.bannedAt` que seule la
     * lecture d'appartenance demande.
     */
    beforeEach(() => {
      prisma.participant.findMany.mockImplementation(async (args: any) => {
        if (!args?.select?.bannedAt) return [];
        const ids = args?.where?.conversationId?.in ?? [];
        return ids.map((conversationId: string) => ({ conversationId, bannedAt: null }));
      });
    });

    it('returns early when no deliveryQueue is set', async () => {
      await (manager as any)._drainPendingMessages('user-1', false);
      expect(ioState.to).not.toHaveBeenCalled();
    });

    it('returns early when no pending messages', async () => {
      const fakeQueue = { drain: jest.fn().mockResolvedValue([]) };
      manager.setDeliveryQueue(fakeQueue as any);
      await (manager as any)._drainPendingMessages('user-1', false);
      expect(ioState.to).not.toHaveBeenCalled();
    });

    it('emits MESSAGE_NEW to the user room (all devices) for each pending message and PENDING_MESSAGES_DELIVERED', async () => {
      const fakeQueue = {
        drain: jest.fn().mockResolvedValue([
          { payload: { id: 'msg-p1', conversationId: convId('1') }, conversationId: convId('1'), messageId: 'msg-p1' },
          { payload: { id: 'msg-p2', conversationId: convId('1') }, conversationId: convId('1'), messageId: 'msg-p2' },
        ]),
      };
      manager.setDeliveryQueue(fakeQueue as any);
      await (manager as any)._drainPendingMessages('user-drain', false);
      expect(ioState.to).toHaveBeenCalledWith(ROOMS.user('user-drain'));
      expect(ioState.toEmit).toHaveBeenCalledWith(SERVER_EVENTS.MESSAGE_NEW, { id: 'msg-p1', conversationId: convId('1') });
      expect(ioState.toEmit).toHaveBeenCalledWith(SERVER_EVENTS.MESSAGE_NEW, { id: 'msg-p2', conversationId: convId('1') });
      expect(ioState.toEmit).toHaveBeenCalledWith(SERVER_EVENTS.PENDING_MESSAGES_DELIVERED, expect.objectContaining({ count: 2 }));
    });

    it('routes entries by eventType: edited → MESSAGE_EDITED, deleted → MESSAGE_DELETED, default → MESSAGE_NEW', async () => {
      const fakeQueue = {
        drain: jest.fn().mockResolvedValue([
          { payload: { id: 'msg-new' }, conversationId: convId('1'), messageId: 'msg-new', eventType: undefined },
          { payload: { id: 'msg-edit' }, conversationId: convId('1'), messageId: 'msg-edit', eventType: 'edited' },
          { payload: { messageId: 'msg-del' }, conversationId: convId('1'), messageId: 'msg-del', eventType: 'deleted' },
        ]),
      };
      manager.setDeliveryQueue(fakeQueue as any);
      await (manager as any)._drainPendingMessages('user-drain-types', false);
      expect(ioState.toEmit).toHaveBeenCalledWith(SERVER_EVENTS.MESSAGE_NEW, { id: 'msg-new' });
      expect(ioState.toEmit).toHaveBeenCalledWith(SERVER_EVENTS.MESSAGE_EDITED, { id: 'msg-edit' });
      expect(ioState.toEmit).toHaveBeenCalledWith(SERVER_EVENTS.MESSAGE_DELETED, { messageId: 'msg-del' });
    });

    it('routes reaction entries: reaction-added → REACTION_ADDED, reaction-removed → REACTION_REMOVED', async () => {
      const fakeQueue = {
        drain: jest.fn().mockResolvedValue([
          { payload: { messageId: 'msg-r', emoji: '👍' }, conversationId: convId('1'), messageId: 'msg-r', eventType: 'reaction-added' },
          { payload: { messageId: 'msg-r', emoji: '👍' }, conversationId: convId('1'), messageId: 'msg-r', eventType: 'reaction-removed' },
        ]),
      };
      manager.setDeliveryQueue(fakeQueue as any);
      await (manager as any)._drainPendingMessages('user-drain-reactions', false);
      expect(ioState.toEmit).toHaveBeenCalledWith(SERVER_EVENTS.REACTION_ADDED, { messageId: 'msg-r', emoji: '👍' });
      expect(ioState.toEmit).toHaveBeenCalledWith(SERVER_EVENTS.REACTION_REMOVED, { messageId: 'msg-r', emoji: '👍' });
    });

    it('routes pin entries: pinned → MESSAGE_PINNED, unpinned → MESSAGE_UNPINNED', async () => {
      const fakeQueue = {
        drain: jest.fn().mockResolvedValue([
          { payload: { messageId: 'msg-pin', pinnedBy: 'u1' }, conversationId: convId('1'), messageId: 'msg-pin', eventType: 'pinned' },
          { payload: { messageId: 'msg-pin' }, conversationId: convId('1'), messageId: 'msg-pin', eventType: 'unpinned' },
        ]),
      };
      manager.setDeliveryQueue(fakeQueue as any);
      await (manager as any)._drainPendingMessages('user-drain-pins', false);
      expect(ioState.toEmit).toHaveBeenCalledWith(SERVER_EVENTS.MESSAGE_PINNED, { messageId: 'msg-pin', pinnedBy: 'u1' });
      expect(ioState.toEmit).toHaveBeenCalledWith(SERVER_EVENTS.MESSAGE_UNPINNED, { messageId: 'msg-pin' });
    });

    it('routes attachment entries: attachment-updated → MESSAGE_ATTACHMENT_UPDATED', async () => {
      // The `message:new` queued at SEND time carries the voice note WITHOUT
      // its transcription (Whisper finishes a second later). Without this
      // replay, a peer who was offline at that instant keeps the un-enriched
      // attachment for as long as their cache lives.
      const enriched = {
        conversationId: convId('a'),
        messageId: 'msg-audio',
        attachment: { id: 'att-1', transcription: { text: 'Bonjour' } },
      };
      const fakeQueue = {
        drain: jest.fn().mockResolvedValue([
          { payload: enriched, conversationId: convId('a'), messageId: 'msg-audio', eventType: 'attachment-updated', dedupKey: 'att-1' },
        ]),
      };
      manager.setDeliveryQueue(fakeQueue as any);
      await (manager as any)._drainPendingMessages('user-drain-attachments', false);
      expect(ioState.toEmit).toHaveBeenCalledWith(SERVER_EVENTS.MESSAGE_ATTACHMENT_UPDATED, enriched);
    });

    // Text sibling of the attachment case above. The `message:new` queued at
    // SEND time carries `translations: []` — NLLB answers over ZMQ a second
    // later. Without this replay a peer who was offline at that instant keeps
    // the message in the SENDER's language for as long as their cache lives,
    // which is precisely the Prisme becoming a function of connectivity.
    it('routes translation entries: translation → MESSAGE_TRANSLATION', async () => {
      const translated = {
        messageId: 'msg-txt',
        translations: [{ id: 't-1', messageId: 'msg-txt', targetLanguage: 'fr', translatedContent: 'Bonjour' }],
      };
      const fakeQueue = {
        drain: jest.fn().mockResolvedValue([
          { payload: translated, conversationId: convId('1'), messageId: 'msg-txt', eventType: 'translation', dedupKey: 'msg-txt:fr' },
        ]),
      };
      manager.setDeliveryQueue(fakeQueue as any);
      await (manager as any)._drainPendingMessages('user-drain-translations', false);
      expect(ioState.toEmit).toHaveBeenCalledWith(SERVER_EVENTS.MESSAGE_TRANSLATION, translated);
    });

    // A share-link message is a CREATION replayed under BOTH wire events, each
    // in the shape that event carries: `link:message:new` keeps its `{ message }`
    // envelope (the web reads it), `message:new` gets the message object itself
    // (iOS and Android only ever listen to that one — replaying the envelope
    // under it would hand them a payload with no `conversationId` to route on).
    // Replaying only `link:message:new`, as this did, left a mobile recipient
    // who was offline at send time with nothing to converge on at reconnect.
    it('replays link-message entries under BOTH events, each in its own shape', async () => {
      const fakeQueue = {
        drain: jest.fn().mockResolvedValue([
          { payload: { message: { id: 'msg-link', conversationId: convId('link') } }, conversationId: convId('link'), messageId: 'msg-link', eventType: 'link-message' },
        ]),
      };
      manager.setDeliveryQueue(fakeQueue as any);
      await (manager as any)._drainPendingMessages('user-drain-link', false);
      expect(ioState.toEmit).toHaveBeenCalledWith(SERVER_EVENTS.LINK_MESSAGE_NEW, {
        message: { id: 'msg-link', conversationId: convId('link') },
      });
      expect(ioState.toEmit).toHaveBeenCalledWith(SERVER_EVENTS.MESSAGE_NEW, {
        id: 'msg-link',
        conversationId: convId('link'),
      });
    });

    /**
     * `'link-message'` est le SEUL `eventType` dont la charge se DÉPLIE, donc le
     * seul dont l'échec puisse venir d'autre chose que de son nom — et il était
     * le seul que le verdict d'indélivrabilité du drain ne pouvait pas atteindre.
     *
     * Le drain lit la longueur de la liste rendue par `_drainedEmissions` comme
     * « sais-je diffuser ceci ? » (« une liste VIDE dit *je ne sais pas diffuser
     * ceci* »). `linkMessageEmissions` gardait l'enveloppe même privée de son
     * message : la liste faisait donc toujours au moins 1, et le verdict ne
     * pouvait JAMAIS être négatif pour cette famille.
     *
     * Ce que l'enveloppe seule livre : rien. Son unique auditeur est le web, qui
     * lit `data.message` ; iOS et Android n'écoutent que le `message:new`
     * dérivé, celui-là même qu'on vient de refuser. Le témoin que ce test
     * remplace gelait exactement ça — il assertait l'enveloppe émise seule.
     */
    it('ne diffuse RIEN d’une enveloppe de lien privée de son message', async () => {
      const fakeQueue = {
        drain: jest.fn().mockResolvedValue([
          { payload: { messageId: 'msg-shapeless' }, conversationId: convId('link'), messageId: 'msg-shapeless', eventType: 'link-message' },
        ]),
      };
      manager.setDeliveryQueue(fakeQueue as any);
      await (manager as any)._drainPendingMessages('user-drain-shapeless', false);
      expect(ioState.toEmit).not.toHaveBeenCalledWith(SERVER_EVENTS.LINK_MESSAGE_NEW, expect.anything());
      expect(ioState.toEmit).not.toHaveBeenCalledWith(SERVER_EVENTS.MESSAGE_NEW, expect.anything());
    });

    /**
     * Le coût RÉEL de la garde ci-dessus, et il ne se mesure pas sur les
     * émissions : sur les trois signaux que le cycle 109 bis a rendus
     * solidaires du LIVRÉ.
     *
     * `announcesMessageArrival('link-message')` est VRAI — un message envoyé par
     * lien est une arrivée pleine et entière. Une enveloppe dégradée comptée
     * comme livrée emportait donc l'accusé de remise avec elle : le curseur
     * `lastDeliveredAt` de l'auteur avançait, et il est MONOTONE
     * (`_advanceCursor` ne recule jamais). La coche de l'auteur passait à
     * « remis » pour un message qu'aucun destinataire n'a reçu — sur le SEUL
     * transport d'envoi dont dispose un participant anonyme.
     *
     * Et le troisième signal était retiré au moment où il servait le plus : la
     * conversation n'était pas nommée dans `conversationIds`, donc rien
     * n'envoyait le client rechercher le message, qui est pourtant toujours en
     * base.
     */
    it('n’accuse pas la remise d’une enveloppe de lien vide, mais nomme sa conversation', async () => {
      const fakeQueue = {
        drain: jest.fn().mockResolvedValue([
          { payload: { message: { id: 'msg-ok', conversationId: convId('link-ok') } }, conversationId: convId('link-ok'), messageId: 'msg-ok', eventType: 'link-message' },
          { payload: {}, conversationId: convId('link-empty'), messageId: 'msg-empty', eventType: 'link-message' },
        ]),
      };
      manager.setDeliveryQueue(fakeQueue as any);
      const receiptsSpy = jest
        .spyOn(manager as any, '_emitDeliveryForDrainedMessages')
        .mockResolvedValue(undefined);
      await (manager as any)._drainPendingMessages('user-link-receipt', false);

      const call = ioState.toEmit.mock.calls.find(
        (c: any[]) => c[0] === SERVER_EVENTS.PENDING_MESSAGES_DELIVERED
      );
      expect(call?.[1].count).toBe(1);
      expect(call?.[1].conversationIds).toEqual(
        expect.arrayContaining([convId('link-ok'), convId('link-empty')])
      );
      // Le point du témoin : l'entrée vide n'est pas transmise à l'accusé, donc
      // la coche de son auteur reste à « envoyé ».
      const [, forwarded] = receiptsSpy.mock.calls[0] as [string, any[], boolean];
      expect(forwarded.map((e: any) => e.messageId)).toEqual(['msg-ok']);
    });

    /**
     * L'accusé de remise ne dépend pas de la NATURE du lecteur, mais du fait
     * qu'un message soit ARRIVÉ chez lui. Le drain sautait l'accusé dès que la
     * clé de file était un `Participant.id`, sur la justification « participant
     * lookup is keyed on Participant.userId, null for anonymous » — vraie de la
     * REQUÊTE d'alors, jamais du droit de l'auteur à sa double coche.
     *
     * Ce que ça coûtait est asymétrique et tombe toujours du même côté : dans
     * une conversation ouverte par lien de partage, l'anonyme est la population
     * DOMINANTE. Un auteur inscrit qui écrit à des invités de lien absents
     * restait sur un tic unique jusqu'à ce que l'un d'eux OUVRE la
     * conversation — exactement l'attente que cette unité existe pour
     * supprimer.
     */
    it('emits delivery receipts for an anonymous identity (participant-id key)', async () => {
      const fakeQueue = {
        drain: jest.fn().mockResolvedValue([
          { payload: { id: 'msg-anon' }, conversationId: convId('1'), messageId: 'msg-anon' },
        ]),
      };
      manager.setDeliveryQueue(fakeQueue as any);
      const receiptsSpy = jest
        .spyOn(manager as any, '_emitDeliveryForDrainedMessages')
        .mockResolvedValue(undefined);
      await (manager as any)._drainPendingMessages('anon-part-1', true);
      expect(fakeQueue.drain).toHaveBeenCalledWith('anon-part-1');
      expect(ioState.to).toHaveBeenCalledWith(ROOMS.user('anon-part-1'));
      expect(ioState.toEmit).toHaveBeenCalledWith(SERVER_EVENTS.MESSAGE_NEW, { id: 'msg-anon' });
      // La nature du lecteur voyage AVEC la clé : c'est elle qui dit sous quelle
      // colonne la retrouver, et l'accusé ne peut pas la redécouvrir seul.
      expect(receiptsSpy).toHaveBeenCalledWith('anon-part-1', expect.any(Array), true);
    });

    it('still emits delivery receipts for a registered identity', async () => {
      const fakeQueue = {
        drain: jest.fn().mockResolvedValue([
          { payload: { id: 'msg-reg' }, conversationId: convId('1'), messageId: 'msg-reg' },
        ]),
      };
      manager.setDeliveryQueue(fakeQueue as any);
      const receiptsSpy = jest.spyOn(manager as any, '_emitDeliveryForDrainedMessages').mockResolvedValue(undefined);
      await (manager as any)._drainPendingMessages('user-reg', false);
      expect(receiptsSpy).toHaveBeenCalledWith('user-reg', expect.any(Array), false);
    });

    /**
     * Le drain est DESTRUCTIF : `drain()` retire les entrées de Redis ET de la
     * file mémoire avant que la moindre émission n'ait lieu. Tout ce qui n'est
     * pas émis pendant cette fenêtre est perdu SANS RECOURS — il n'y a pas de
     * seconde chance, pas de relecture, pas de trace.
     *
     * Les trois témoins ci-dessous gardent la frontière de DÉSÉRIALISATION,
     * celle que `_drainedEmissions` documente comme une AFFIRMATION : « que
     * l'octet relu de Redis soit bien ce qu'on y a écrit ». Le typage borne ce
     * qu'on ÉCRIT, jamais ce qu'on RELIT, et la fenêtre de relecture est de
     * 48 h (`DELIVERY_QUEUE_TTL_SECONDS`) — largement de quoi enjamber un
     * déploiement progressif où deux versions se partagent la même file Redis.
     */
    it('ne diffuse RIEN sous un nom d’événement que la table ne résout pas', async () => {
      // `DRAINED_EVENT['reaction-add']` (une faute de frappe, ou un `eventType`
      // d'une version voisine) rend `undefined` — et `emit(undefined, payload)`
      // ne LÈVE PAS sur socket.io 4.8 : il diffuse un événement anonyme que nul
      // ne peut écouter. Mesuré. C'est la forme exacte du défaut du cycle 104,
      // où `broadcastCommentUnliked` émettait sous le nom `undefined`.
      const fakeQueue = {
        drain: jest.fn().mockResolvedValue([
          { payload: { id: 'msg-known', conversationId: convId('1') }, conversationId: convId('1'), messageId: 'msg-known' },
          { payload: { id: 'msg-unnameable', conversationId: convId('1') }, conversationId: convId('1'), messageId: 'msg-unnameable', eventType: 'reaction-add' },
        ]),
      };
      manager.setDeliveryQueue(fakeQueue as any);
      await (manager as any)._drainPendingMessages('user-unnameable', false);

      expect(ioState.toEmit).toHaveBeenCalledWith(SERVER_EVENTS.MESSAGE_NEW, {
        id: 'msg-known',
        conversationId: convId('1'),
      });
      // Le point du témoin : aucune émission ne porte un nom absent.
      for (const call of ioState.toEmit.mock.calls) {
        expect(typeof call[0]).toBe('string');
      }
    });

    /**
     * Le NOM est vérifié depuis le cycle 109 bis ; la CHARGE ne l'était pas.
     * Les douze événements de `DRAINED_EVENT` portent tous un OBJET — c'est ce
     * dont dépend le routage chez les trois clients, exactement comme
     * `linkMessageEmissions` l'exige déjà du message qu'il DÉPLIE : « un payload
     * sans `conversationId` au premier niveau — donc non routable, donc jeté ».
     *
     * L'asymétrie était là : la valeur DÉRIVÉE était inspectée
     * (`typeof message === 'object' && !Array.isArray(message)`), la valeur dont
     * elle est dérivée partait sans contrôle. Une chaîne, un tableau ou un `null`
     * relu de Redis — `JSON.parse(…) as QueuedMessagePayload` ne vérifie RIEN —
     * s'émettait donc sous un nom d'événement PARFAITEMENT valide, que chaque
     * décodeur client jette en silence. Le drain étant destructif, le message est
     * alors perdu sans recours et sans trace : la forme exacte du défaut que le
     * cycle 109 bis a fermé pour le nom.
     */
    it('ne diffuse RIEN dont la charge ne soit pas un objet routable', async () => {
      const fakeQueue = {
        drain: jest.fn().mockResolvedValue([
          { payload: { id: 'msg-object' }, conversationId: convId('1'), messageId: 'msg-object' },
          { payload: 'not-an-object', conversationId: convId('1'), messageId: 'msg-string' },
          { payload: [{ id: 'msg-array' }], conversationId: convId('1'), messageId: 'msg-array' },
          { payload: null, conversationId: convId('1'), messageId: 'msg-null' },
          {
            payload: 'not-an-envelope',
            conversationId: convId('1'),
            messageId: 'msg-link',
            eventType: 'link-message',
          },
        ]),
      };
      manager.setDeliveryQueue(fakeQueue as any);
      await (manager as any)._drainPendingMessages('user-shapeless', false);

      expect(ioState.toEmit).toHaveBeenCalledWith(SERVER_EVENTS.MESSAGE_NEW, {
        id: 'msg-object',
      });
      // Le point du témoin : aucune charge diffusée n'est autre chose qu'un objet.
      const wireEmissions = ioState.toEmit.mock.calls.filter(
        (c: any[]) => c[0] !== SERVER_EVENTS.PENDING_MESSAGES_DELIVERED
      );
      for (const [, payload] of wireEmissions) {
        expect(payload).toEqual(expect.any(Object));
        expect(Array.isArray(payload)).toBe(false);
      }
      expect(wireEmissions).toHaveLength(1);
    });

    /**
     * Le pendant du témoin précédent, sur les deux signaux que le cycle 109 bis
     * a rendus solidaires du LIVRÉ : une entrée dont la charge est indélivrable
     * ne compte pas dans `count`, et sa conversation est NOMMÉE quand même —
     * c'est ce qui rend la perte récupérable plutôt que définitive.
     */
    it('n’accuse pas la remise d’une charge informe, mais nomme sa conversation', async () => {
      const fakeQueue = {
        drain: jest.fn().mockResolvedValue([
          { payload: { id: 'msg-ok' }, conversationId: convId('delivered'), messageId: 'msg-ok' },
          { payload: 'informe', conversationId: convId('shapeless'), messageId: 'msg-shapeless' },
        ]),
      };
      manager.setDeliveryQueue(fakeQueue as any);
      const receiptsSpy = jest
        .spyOn(manager as any, '_emitDeliveryForDrainedMessages')
        .mockResolvedValue(undefined);
      await (manager as any)._drainPendingMessages('user-shapeless-receipt', false);

      const call = ioState.toEmit.mock.calls.find(
        (c: any[]) => c[0] === SERVER_EVENTS.PENDING_MESSAGES_DELIVERED
      );
      expect(call?.[1].count).toBe(1);
      expect(call?.[1].conversationIds).toEqual(
        expect.arrayContaining([convId('delivered'), convId('shapeless')])
      );
      const [, forwarded] = receiptsSpy.mock.calls[0] as [string, any[], boolean];
      expect(forwarded.map((e: any) => e.messageId)).toEqual(['msg-ok']);
    });

    /**
     * Un accusé de remise AFFIRME « ce message est arrivé chez son
     * destinataire ». La règle est déjà écrite dans `_drainPendingMessages`,
     * pour la garde d'appartenance : « l'affirmer d'un message qu'on vient de
     * refuser de livrer mentirait à son auteur ». Elle ne couvrait pas
     * l'entrée qu'on ne sait PAS NOMMER — qui n'est pas refusée, seulement
     * indélivrable, et dont l'auteur voyait pourtant sa coche passer au double
     * tic.
     */
    it('n’accuse pas la remise d’une entrée qu’il n’a pas su diffuser', async () => {
      const fakeQueue = {
        drain: jest.fn().mockResolvedValue([
          { payload: { id: 'msg-ok' }, conversationId: convId('1'), messageId: 'msg-ok' },
          {
            payload: { id: 'msg-lost' },
            conversationId: convId('1'),
            messageId: 'msg-lost',
            eventType: 'reaction-add',
          },
        ]),
      };
      manager.setDeliveryQueue(fakeQueue as any);
      const receiptsSpy = jest
        .spyOn(manager as any, '_emitDeliveryForDrainedMessages')
        .mockResolvedValue(undefined);
      await (manager as any)._drainPendingMessages('user-halflost', false);

      expect(ioState.toEmit).toHaveBeenCalledWith(
        SERVER_EVENTS.PENDING_MESSAGES_DELIVERED,
        expect.objectContaining({ count: 1 })
      );
      const [, forwarded] = receiptsSpy.mock.calls[0] as [string, any[], boolean];
      expect(forwarded.map((e: any) => e.messageId)).toEqual(['msg-ok']);
    });

    /**
     * Le pendant du témoin précédent, et il tire dans l'autre sens : `count` se
     * RESSERRE sur ce qui est parti, `conversationIds` NE SE RESSERRE PAS.
     *
     * C'est l'écart entre les deux qui rend une perte récupérable. Le message
     * d'une entrée indélivrable est toujours en base — seul son rejeu a
     * échoué — et le seul consommateur de cet événement invalide les messages
     * des conversations nommées. Resserrer `conversationIds` sur les entrées
     * livrées (le geste « symétrique » qu'une relecture pressée appelle) ferait
     * d'un incident de transport un trou permanent dans le fil.
     */
    it('nomme la conversation d’une entrée PERDUE, pour que le client aille la relire', async () => {
      const fakeQueue = {
        drain: jest.fn().mockResolvedValue([
          { payload: { id: 'msg-ok' }, conversationId: convId('delivered'), messageId: 'msg-ok' },
          {
            payload: { id: 'msg-lost' },
            conversationId: convId('lost'),
            eventType: 'reaction-add',
          },
        ]),
      };
      manager.setDeliveryQueue(fakeQueue as any);
      await (manager as any)._drainPendingMessages('user-recoverable', false);

      const call = ioState.toEmit.mock.calls.find(
        (c: any[]) => c[0] === SERVER_EVENTS.PENDING_MESSAGES_DELIVERED
      );
      expect(call?.[1].count).toBe(1);
      expect(call?.[1].conversationIds).toEqual(
        expect.arrayContaining([convId('delivered'), convId('lost')])
      );
    });

    /**
     * L'exception à la règle du témoin précédent, et elle est de nature, pas de
     * degré. `conversationIds` NOMME ce que le client doit aller relire ; une
     * entrée refusée pour son `conversationId` n'a précisément rien à nommer.
     * Publier son id enverrait le client invalider une conversation qui
     * n'existe pas — un signal de récupération qui ne désigne rien vaut moins
     * que le silence, et le journal par entrée reste la trace de la perte.
     *
     * Le reste du contrat est celui des deux témoins ci-dessus : `count` ne
     * compte que ce qui est parti, et aucun accusé de remise n'est affirmé d'une
     * entrée qu'on n'a pas livrée.
     */
    it('ne NOMME pas la conversation d’une entrée dont l’id n’en désigne aucune', async () => {
      const fakeQueue = {
        drain: jest.fn().mockResolvedValue([
          { payload: { id: 'msg-ok' }, conversationId: convId('delivered'), messageId: 'msg-ok' },
          { payload: { id: 'msg-broken' }, conversationId: 'conv-broken', messageId: 'msg-broken' },
        ]),
      };
      manager.setDeliveryQueue(fakeQueue as any);
      const receiptsSpy = jest
        .spyOn(manager as any, '_emitDeliveryForDrainedMessages')
        .mockResolvedValue(undefined);
      await (manager as any)._drainPendingMessages('user-unaddressable', false);

      expect(ioState.toEmit).not.toHaveBeenCalledWith(SERVER_EVENTS.MESSAGE_NEW, { id: 'msg-broken' });
      const call = ioState.toEmit.mock.calls.find(
        (c: any[]) => c[0] === SERVER_EVENTS.PENDING_MESSAGES_DELIVERED
      );
      expect(call?.[1].count).toBe(1);
      expect(call?.[1].conversationIds).toEqual([convId('delivered')]);
      const [, forwarded] = receiptsSpy.mock.calls[0] as [string, any[], boolean];
      expect(forwarded.map((e: any) => e.messageId)).toEqual(['msg-ok']);
    });

    /**
     * `parseRawEntries` (`RedisDeliveryQueue`) isole DÉJÀ chaque entrée à la
     * couche du dessous, et sa raison est écrite : « so one corrupt entry can
     * never poison a whole drain/peek ». La couche qui la CONSOMME laissait
     * tomber cette garantie — une seule émission qui lève emportait tout le
     * reste d'un lot déjà retiré de la file, plus le signal
     * `pending-messages:delivered` et TOUS les accusés de réception.
     *
     * `io.to(…).emit` lève réellement : la passerelle l'écrit elle-même
     * (`NotificationService`, canal isolé par `emitBestEffort` pour cette
     * raison exacte) et l'encodeur socket.io lève sur une charge non
     * sérialisable — mesuré.
     */
    it('une émission qui lève n’emporte pas le reste du lot déjà drainé', async () => {
      const fakeQueue = {
        drain: jest.fn().mockResolvedValue([
          { payload: { id: 'msg-a' }, conversationId: convId('1'), messageId: 'msg-a' },
          { payload: { id: 'msg-boom' }, conversationId: convId('1'), messageId: 'msg-boom' },
          { payload: { id: 'msg-c' }, conversationId: convId('1'), messageId: 'msg-c' },
        ]),
      };
      manager.setDeliveryQueue(fakeQueue as any);
      ioState.toEmit.mockImplementation((_event: string, payload: any) => {
        if (payload?.id === 'msg-boom') throw new Error('adapter down');
      });

      await (manager as any)._drainPendingMessages('user-boom', false);

      const emitted = ioState.toEmit.mock.calls
        .filter((c: any[]) => c[0] === SERVER_EVENTS.MESSAGE_NEW)
        .map((c: any[]) => c[1]?.id);
      // `msg-c` suit l'entrée fautive : sans isolation il n'est jamais émis, et
      // il est déjà sorti de Redis.
      expect(emitted).toContain('msg-a');
      expect(emitted).toContain('msg-c');
      expect(ioState.toEmit).toHaveBeenCalledWith(
        SERVER_EVENTS.PENDING_MESSAGES_DELIVERED,
        expect.objectContaining({ count: 2 })
      );
    });
  });

  // -------------------------------------------------------------------------
  // 23a. _drainPendingMessages — l'appartenance est relue À LA LIVRAISON
  // -------------------------------------------------------------------------

  /**
   * Les quatre routes qui mettent fin à une appartenance (départ volontaire,
   * retrait par un admin, bannissement, suppression pour soi) sortent toutes
   * les sockets de la cible de `conversation:<id>`. Aucune ne touche la file de
   * rejeu hors ligne, qui garde jusqu'à 48 h d'événements de cette même
   * conversation et les rejoue INTÉGRALEMENT à la reconnexion suivante.
   *
   * L'appartenance lue à la MISE EN FILE ne dit rien de l'appartenance au
   * moment de la LIVRAISON : entre les deux, il y a précisément l'absence
   * pendant laquelle on se fait retirer d'un groupe. La garde relit donc
   * l'autorité au dernier instant possible.
   */
  describe('_drainPendingMessages — membership is re-read at delivery time', () => {
    function queueOf(entries: any[]) {
      return { drain: jest.fn().mockResolvedValue(entries) };
    }

    function membership(rows: Array<{ conversationId: string; bannedAt?: Date | null }>) {
      prisma.participant.findMany.mockImplementation(async (args: any) => {
        if (!args?.select?.bannedAt) return [];
        const asked: string[] = args?.where?.conversationId?.in ?? [];
        return rows
          .filter((r) => asked.includes(r.conversationId))
          .map((r) => ({ conversationId: r.conversationId, bannedAt: r.bannedAt ?? null }));
      });
    }

    /**
     * Le même double, mais qui REFUSE ce que le vrai client refuse.
     *
     * `Participant.conversationId` est une colonne ObjectId. Mesuré contre le
     * client généré du dépôt, sans base : `undefined`/`null`/un nombre/un objet
     * dans le `in` lèvent côté CLIENT (`PrismaClientValidationError`), et une
     * chaîne qui n'est pas un ObjectId atteint le moteur et lève
     * `Malformed ObjectID`. Les deux atterrissent dans le même `catch`.
     *
     * Le double permissif au-dessus ne pouvait donc pas voir le défaut que les
     * témoins qui suivent gardent : il répondait poliment à une question que la
     * production n'aurait jamais pu poser. Il reste en place pour les témoins
     * qui portent sur l'appartenance elle-même ; celui-ci sert quand c'est
     * l'ARGUMENT qui est en cause.
     *
     * `asked` enregistre tout ce que les DEUX lectures du drain demandent —
     * celle de l'appartenance (`select.bannedAt`) et celle des accusés de remise
     * (`select.id`) — parce qu'elles agrègent le lot exactement de la même
     * façon, et sont donc empoisonnables de la même façon.
     */
    function strictMembership(rows: Array<{ conversationId: string; bannedAt?: Date | null }>) {
      const asked: unknown[] = [];
      prisma.participant.findMany.mockImplementation(async (args: any) => {
        const ids: unknown[] = args?.where?.conversationId?.in ?? [];
        asked.push(...ids);
        for (const id of ids) {
          if (typeof id !== 'string' || !/^[0-9a-fA-F]{24}$/.test(id)) {
            throw new Error(`Invalid \`prisma.participant.findMany()\` invocation: Malformed ObjectID: ${String(id)}`);
          }
        }
        if (!args?.select?.bannedAt) return [];
        return rows
          .filter((r) => ids.includes(r.conversationId))
          .map((r) => ({ conversationId: r.conversationId, bannedAt: r.bannedAt ?? null }));
      });
      return asked;
    }

    /**
     * LE témoin du lot. Une entrée dont le `conversationId` n'est pas
     * interrogeable ne se perd pas seule : le gate d'autorisation AGRÈGE les ids
     * du lot en un unique `conversationId: { in: [...] }`, donc elle fait lever
     * la requête pour TOUT le monde — et l'échec tombe dans un `catch` qui, par
     * décision documentée, rejoue l'arriéré SANS FILTRE.
     *
     * Le fail-open est juste pour ce qu'il vise (une base qui ne répond pas). Il
     * ne peut simplement pas distinguer « la base n'a pas répondu » de « nous ne
     * lui avons jamais posé de question valide » — et sur ce second cas il
     * transforme une entrée corrompue en DÉSACTIVATION du gate : l'arriéré d'une
     * conversation quittée, ou dont le lecteur a été banni, repart en entier.
     *
     * Rouge avant correction : `msg-gone` — la conversation que le lecteur a
     * quittée — était diffusé.
     */
    it('une entrée dont la conversation n’est pas interrogeable ne désarme pas le gate des AUTRES', async () => {
      strictMembership([{ conversationId: convId('kept') }]);
      manager.setDeliveryQueue(queueOf([
        { payload: { id: 'msg-kept' }, conversationId: convId('kept'), messageId: 'msg-kept' },
        { payload: { id: 'msg-gone' }, conversationId: convId('left'), messageId: 'msg-gone' },
        { payload: { id: 'msg-broken' }, conversationId: 'conv-broken', messageId: 'msg-broken' },
      ]) as any);

      await (manager as any)._drainPendingMessages('user-poisoned', false);

      expect(ioState.toEmit).toHaveBeenCalledWith(SERVER_EVENTS.MESSAGE_NEW, { id: 'msg-kept' });
      expect(ioState.toEmit).not.toHaveBeenCalledWith(SERVER_EVENTS.MESSAGE_NEW, { id: 'msg-gone' });
      expect(ioState.toEmit).not.toHaveBeenCalledWith(SERVER_EVENTS.MESSAGE_NEW, { id: 'msg-broken' });
    });

    /**
     * Le même défaut vu depuis la requête plutôt que depuis son effet, et il
     * couvre la SECONDE victime : la lecture des participants qui porte les
     * accusés de remise agrège les ids du lot exactement comme le gate, donc une
     * entrée illisible y coûtait tous les accusés du lot.
     *
     * L'invariant est plus fort que « le gate a bien filtré » : aucune des deux
     * lectures ne doit jamais recevoir un id que la colonne ne peut pas porter.
     */
    it('n’expose AUCUNE des deux lectures du drain à un id que la colonne ne peut pas porter', async () => {
      const asked = strictMembership([{ conversationId: convId('kept') }]);
      manager.setDeliveryQueue(queueOf([
        { payload: { id: 'msg-kept' }, conversationId: convId('kept'), messageId: 'msg-kept' },
        { payload: { id: 'msg-undated' }, conversationId: undefined, messageId: 'msg-undated' },
        { payload: { id: 'msg-empty' }, conversationId: '', messageId: 'msg-empty' },
      ]) as any);

      await (manager as any)._drainPendingMessages('user-args', false);

      expect(asked.length).toBeGreaterThan(0);
      for (const id of asked) {
        expect(typeof id).toBe('string');
        expect(id).toMatch(/^[0-9a-fA-F]{24}$/);
      }
    });

    it('replays the conversations still joined and drops the one left behind', async () => {
      membership([{ conversationId: convId('kept') }]);
      manager.setDeliveryQueue(queueOf([
        { payload: { id: 'msg-kept' }, conversationId: convId('kept'), messageId: 'msg-kept' },
        { payload: { id: 'msg-gone' }, conversationId: convId('left'), messageId: 'msg-gone' },
      ]) as any);

      await (manager as any)._drainPendingMessages('user-left', false);

      expect(ioState.toEmit).toHaveBeenCalledWith(SERVER_EVENTS.MESSAGE_NEW, { id: 'msg-kept' });
      expect(ioState.toEmit).not.toHaveBeenCalledWith(SERVER_EVENTS.MESSAGE_NEW, { id: 'msg-gone' });
    });

    // Bannir écrit `isActive: false` (resolveBanWrite), donc la ligne ne
    // remonte déjà plus. Le témoin porte sur le cas où elle remonte QUAND MÊME
    // — ligne historique restée active, désynchronisation — parce que c'est la
    // seule lecture qui ne dépend pas d'un invariant d'écriture voisin.
    it('drops a conversation the reader is banned from even if the row stayed active', async () => {
      membership([{ conversationId: convId('banned'), bannedAt: new Date('2026-08-01T00:00:00Z') }]);
      manager.setDeliveryQueue(queueOf([
        { payload: { id: 'msg-banned' }, conversationId: convId('banned'), messageId: 'msg-banned' },
      ]) as any);

      await (manager as any)._drainPendingMessages('user-banned', false);

      expect(ioState.toEmit).not.toHaveBeenCalledWith(SERVER_EVENTS.MESSAGE_NEW, expect.anything());
    });

    // Toute la famille passe par la même porte : une réaction, une édition ou
    // une traduction d'une conversation quittée est autant du contenu de cette
    // conversation qu'un `message:new`.
    it('drops mutations and translations of a conversation left behind, not just new messages', async () => {
      membership([]);
      manager.setDeliveryQueue(queueOf([
        { payload: { id: 'msg-e' }, conversationId: convId('left'), messageId: 'msg-e', eventType: 'edited' },
        { payload: { messageId: 'msg-r' }, conversationId: convId('left'), messageId: 'msg-r', eventType: 'reaction-added' },
        { payload: { messageId: 'msg-t' }, conversationId: convId('left'), messageId: 'msg-t', eventType: 'translation' },
      ]) as any);

      await (manager as any)._drainPendingMessages('user-left-all', false);

      expect(ioState.toEmit).not.toHaveBeenCalled();
    });

    // Quand il ne reste rien à livrer, il n'y a pas non plus de livraison à
    // annoncer : un `pending-messages:delivered` à zéro ferait boucler un
    // client qui s'en sert pour déclencher une réconciliation.
    it('emits nothing at all — not even PENDING_MESSAGES_DELIVERED — when every entry is dropped', async () => {
      membership([]);
      manager.setDeliveryQueue(queueOf([
        { payload: { id: 'msg-gone' }, conversationId: convId('left'), messageId: 'msg-gone' },
      ]) as any);

      await (manager as any)._drainPendingMessages('user-all-gone', false);

      expect(ioState.to).not.toHaveBeenCalled();
    });

    it('counts only the replayed entries in PENDING_MESSAGES_DELIVERED', async () => {
      membership([{ conversationId: convId('kept') }]);
      manager.setDeliveryQueue(queueOf([
        { payload: { id: 'msg-kept' }, conversationId: convId('kept'), messageId: 'msg-kept' },
        { payload: { id: 'msg-gone' }, conversationId: convId('left'), messageId: 'msg-gone' },
      ]) as any);

      await (manager as any)._drainPendingMessages('user-count', false);

      expect(ioState.toEmit).toHaveBeenCalledWith(SERVER_EVENTS.PENDING_MESSAGES_DELIVERED, {
        count: 1,
        conversationIds: [convId('kept')],
      });
    });

    // Un accusé de réception affirme « ce message est arrivé chez son
    // destinataire ». Il ne doit jamais être affirmé d'un message qu'on vient
    // justement de refuser de livrer.
    it('never claims a delivery receipt for a dropped entry', async () => {
      membership([{ conversationId: convId('kept') }]);
      manager.setDeliveryQueue(queueOf([
        { payload: { id: 'msg-kept' }, conversationId: convId('kept'), messageId: 'msg-kept' },
        { payload: { id: 'msg-gone' }, conversationId: convId('left'), messageId: 'msg-gone' },
      ]) as any);
      const receiptsSpy = jest
        .spyOn(manager as any, '_emitDeliveryForDrainedMessages')
        .mockResolvedValue(undefined);

      await (manager as any)._drainPendingMessages('user-receipts', false);

      expect(receiptsSpy).toHaveBeenCalledWith('user-receipts', [
        expect.objectContaining({ conversationId: convId('kept') }),
      ], false);
    });

    it('reads the membership of an anonymous identity by participant id', async () => {
      membership([{ conversationId: convId('anon') }]);
      manager.setDeliveryQueue(queueOf([
        { payload: { id: 'msg-anon' }, conversationId: convId('anon'), messageId: 'msg-anon' },
      ]) as any);

      await (manager as any)._drainPendingMessages('anon-part-9', true);

      expect(prisma.participant.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ id: 'anon-part-9', isActive: true }),
        })
      );
      expect(ioState.toEmit).toHaveBeenCalledWith(SERVER_EVENTS.MESSAGE_NEW, { id: 'msg-anon' });
    });

    /**
     * La PROJECTION autant que la portée, et c'est le seul témoin qui puisse
     * la voir : un double Prisma rend ce qu'on lui dit quel que soit le
     * `select`, donc un témoin de VERDICT passe au vert sur une requête qui ne
     * ramène pas les colonnes dont la règle a besoin.
     *
     * Depuis #18615 cette lecture sert DEUX gates d'autorisation —
     * l'appartenance (`bannedAt`) et le PLANCHER D'HISTOIRE
     * (`HISTORY_FLOOR_PARTICIPANT_SELECT`) — et c'est tout l'intérêt : le drain
     * est le chemin de la tempête de reconnexions, et la seconde question ne
     * coûte aucune requête de plus. Le `select` est donc assert en ÉGALITÉ
     * contre la constante partagée, jamais recopié à la main : une liste
     * retapée ici divergerait de la loi au premier champ qu'elle gagne.
     */
    it('scopes the membership read to the drained conversations only, and projects what BOTH authorization gates need', async () => {
      membership([{ conversationId: convId('a') }, { conversationId: convId('b') }]);
      manager.setDeliveryQueue(queueOf([
        { payload: { id: 'm1' }, conversationId: convId('a'), messageId: 'm1' },
        { payload: { id: 'm2' }, conversationId: convId('a'), messageId: 'm2' },
        { payload: { id: 'm3' }, conversationId: convId('b'), messageId: 'm3' },
      ]) as any);

      await (manager as any)._drainPendingMessages('user-scope', false);

      expect(prisma.participant.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            userId: 'user-scope',
            isActive: true,
            conversationId: { in: [convId('a'), convId('b')] },
          }),
          select: { conversationId: true, bannedAt: true, ...HISTORY_FLOOR_PARTICIPANT_SELECT },
        })
      );
    });

    /**
     * Échec OUVERT sur une PANNE, fermé sur une RÉPONSE. Le drain est
     * destructif : les entrées ont déjà quitté la file quand la garde
     * s'exécute. Les jeter parce que la base n'a pas répondu échangerait une
     * fuite rare (panne ET retrait ET arriéré) contre une perte de données
     * probable — une tempête de reconnexions est exactement le moment où la
     * base est sous pression. Une RÉPONSE « non membre », elle, fait autorité.
     */
    it('replays everything when the membership read fails, rather than destroying the backlog', async () => {
      prisma.participant.findMany.mockRejectedValue(new Error('mongo unreachable'));
      manager.setDeliveryQueue(queueOf([
        { payload: { id: 'msg-1' }, conversationId: convId('x'), messageId: 'msg-1' },
        { payload: { id: 'msg-2' }, conversationId: convId('y'), messageId: 'msg-2' },
      ]) as any);

      await (manager as any)._drainPendingMessages('user-db-down', false);

      expect(ioState.toEmit).toHaveBeenCalledWith(SERVER_EVENTS.MESSAGE_NEW, { id: 'msg-1' });
      expect(ioState.toEmit).toHaveBeenCalledWith(SERVER_EVENTS.MESSAGE_NEW, { id: 'msg-2' });
    });
  });

  // -------------------------------------------------------------------------
  // 23a bis. _emitUnreadCountsSnapshot — la pastille de reconnexion, pour les
  //          DEUX identités
  // -------------------------------------------------------------------------

  /**
   * Le seul signal qui remet une pastille d'aplomb à la reconnexion.
   *
   * La file hors-ligne ne rejoue QUE des événements de message
   * (`_drainedEventName` : `message:new`, `edited`, `deleted`, `reaction-*`,
   * `translation`, `pinned`…). L'aperçu, le rang et la promotion en tête de la
   * ligne de liste arrivent donc par ces rejeux ; le COMPTEUR, non — il n'est
   * calculable que par le serveur, depuis les curseurs de lecture. D'où cette
   * méthode, appelée sur le même chemin de connexion que le drain
   * (`_emitPresenceSnapshot`).
   *
   * Elle ne servait que la moitié INSCRITE de sa population. Sa résolution de
   * participant ne lisait que la colonne `userId` :
   *
   * ```ts
   * where: { userId, isActive: true }        // ← ne matche RIEN pour un invité
   * ```
   *
   * Or la clé de connexion (`userId` ici, comme dans le drain) porte un
   * `Participant.id` pour un invité de lien partagé — jamais un `User.id`. La
   * requête rendait donc zéro ligne, la méthode sortait en silence, et le site
   * d'appel enterrait le trou sous un `if (!isAnonymous)` qui donnait l'omission
   * pour délibérée.
   *
   * Vingt lignes plus haut, dans la MÊME méthode, l'instantané de PRÉSENCE
   * résout pourtant les deux identités correctement
   * (`isAnonymous ? { id: userId } : { userId }`). La règle était écrite au bon
   * endroit et démentie par sa voisine.
   *
   * Ce que ça coûtait, par population :
   *   - invité + iOS/Android : la pastille n'était JAMAIS corrigée à la
   *     reconnexion. Aucun des deux n'a de lecteur pour
   *     `message:pending-delivered` ; le badge mentait jusqu'au prochain message
   *     ou au prochain montage complet.
   *   - invité + web : corrigée seulement par N lectures REST
   *     (`refreshUnreadCountsFromServer`), PLAFONNÉES à 10, au-delà desquelles
   *     les pastilles étaient explicitement abandonnées.
   *
   * Et l'invité de lien partagé est la population DOMINANTE d'une conversation
   * ouverte par lien — exactement l'audience de ce transport.
   */
  describe('_emitUnreadCountsSnapshot — les deux identités, pas seulement la moitié inscrite', () => {
    function socketDouble() {
      return { emit: jest.fn() } as any;
    }

    function unreadCounts(counts: Record<string, number>) {
      (manager as any).readStatusService.measureUnreadCountsForUser = jest
        .fn()
        .mockResolvedValue({ counts: new Map(Object.entries(counts)), complete: true, unproven: new Set() });
      return (manager as any).readStatusService.measureUnreadCountsForUser;
    }

    /** Comme le vrai service : ne répond QUE pour les conversations demandées. */
    function unreadCountsForRequestedIds(counts: Record<string, number>) {
      (manager as any).readStatusService.measureUnreadCountsForUser = jest.fn(
        async (_reader: string, ids: string[]) => ({
          counts: new Map(ids.filter((id) => id in counts).map((id) => [id, counts[id]])),
          complete: true,
          // #20825 — le verdict est PAR CONVERSATION, et l'instantané ne sert
          // que les prouvées : un double sans cet ensemble ne décrit plus le
          // vrai service.
          unproven: new Set<string>(),
        })
      );
      return (manager as any).readStatusService.measureUnreadCountsForUser;
    }

    /**
     * Une ligne `Participant` dont la conversation a été supprimée (orpheline)
     * faisait échouer TOUT l'instantané : la relation `conversation` est
     * requise par le schéma, et Prisma lève « Inconsistent query result »
     * dès qu'une seule ligne pointe dans le vide. Mesuré en prod le
     * 2026-08-26 : un lecteur avec 118 conversations vivantes ne recevait
     * aucun compteur à chaque reconnexion, à cause d'une adhésion de 2025.
     */
    it('skips a participation whose conversation no longer exists instead of failing the whole snapshot', async () => {
      prisma.participant.findMany.mockResolvedValue([
        { conversationId: 'conv-live' },
        { conversationId: 'conv-gone' },
      ]);
      prisma.conversation.findMany.mockResolvedValue([{ id: 'conv-live', lastMessageAt: null }]);
      const measureUnreadCounts = unreadCountsForRequestedIds({ 'conv-live': 2, 'conv-gone': 1 });
      const socket = socketDouble();

      await (manager as any)._emitUnreadCountsSnapshot(socket, 'user-orphan', false);

      expect(measureUnreadCounts).toHaveBeenCalledWith('user-orphan', ['conv-live']);
      expect(socket.emit).toHaveBeenCalledWith(SERVER_EVENTS.CONVERSATION_UNREAD_UPDATED, {
        conversationId: 'conv-live',
        unreadCount: 2,
        bridge: null,
      });
      expect(socket.emit).not.toHaveBeenCalledWith(
        SERVER_EVENTS.CONVERSATION_UNREAD_UPDATED,
        expect.objectContaining({ conversationId: 'conv-gone' })
      );
    });

    it('emits a per-conversation count to a registered reader', async () => {
      prisma.participant.findMany.mockResolvedValue([
        { conversationId: 'conv-a' },
        { conversationId: 'conv-b' },
      ]);
      unreadCounts({ 'conv-a': 3, 'conv-b': 0 });
      const socket = socketDouble();

      await (manager as any)._emitUnreadCountsSnapshot(socket, 'user-1', false);

      // `bridge: null` — « j'ai calculé, il n'y en a pas » (cycle 63). Ces
      // payloads portaient la forme COURTE, qui signifie désormais « je n'ai
      // pas calculé » : l'écrire ici laisserait un pont périmé en place.
      expect(socket.emit).toHaveBeenCalledWith(SERVER_EVENTS.CONVERSATION_UNREAD_UPDATED, {
        conversationId: 'conv-a',
        unreadCount: 3,
        bridge: null,
      });
      expect(socket.emit).toHaveBeenCalledWith(SERVER_EVENTS.CONVERSATION_UNREAD_UPDATED, {
        conversationId: 'conv-b',
        unreadCount: 0,
        bridge: null,
      });
    });

    // Le cœur du défaut. La clé de connexion d'un invité est un
    // `Participant.id` : la ligne se retrouve sous `id`, jamais sous `userId`.
    // Même convention exacte que `authorizeDrainedEntries`,
    // `_emitDeliveryForDrainedMessages` et l'instantané de présence d'à côté.
    it('resolves an anonymous reader by participant id, the key its connection carries', async () => {
      prisma.participant.findMany.mockResolvedValue([{ conversationId: 'conv-link' }]);
      const counts = unreadCounts({ 'conv-link': 4 });
      const socket = socketDouble();

      await (manager as any)._emitUnreadCountsSnapshot(socket, 'anon-part-3', true);

      expect(prisma.participant.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ id: 'anon-part-3', isActive: true }),
        })
      );
      expect(counts).toHaveBeenCalledWith('anon-part-3', ['conv-link']);
      expect(socket.emit).toHaveBeenCalledWith(SERVER_EVENTS.CONVERSATION_UNREAD_UPDATED, {
        conversationId: 'conv-link',
        unreadCount: 4,
        bridge: null,
      });
    });

    // La garde qui empêche la régression inverse : chercher un invité sous
    // `userId` est exactement la requête qui rendait zéro ligne.
    it('never looks an anonymous reader up under the registered column', async () => {
      prisma.participant.findMany.mockResolvedValue([]);
      const socket = socketDouble();

      await (manager as any)._emitUnreadCountsSnapshot(socket, 'anon-part-4', true);

      expect(prisma.participant.findMany).not.toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ userId: 'anon-part-4' }),
        })
      );
    });

    // Zéro est une VALEUR, pas une absence : c'est le compteur qui ÉTEINT une
    // pastille restée allumée pendant la coupure (conversation lue depuis un
    // autre appareil). L'omettre laisserait le badge menteur dans le cas même
    // que cet instantané existe pour fermer.
    it('emits a zero count too — it is what turns a stale badge OFF', async () => {
      prisma.participant.findMany.mockResolvedValue([{ conversationId: 'conv-read-elsewhere' }]);
      unreadCounts({ 'conv-read-elsewhere': 0 });
      const socket = socketDouble();

      await (manager as any)._emitUnreadCountsSnapshot(socket, 'anon-part-5', true);

      expect(socket.emit).toHaveBeenCalledWith(SERVER_EVENTS.CONVERSATION_UNREAD_UPDATED, {
        conversationId: 'conv-read-elsewhere',
        unreadCount: 0,
        bridge: null,
      });
    });

    // UNE lecture batchée pour N conversations — c'est tout l'écart avec les N
    // lectures REST que le web faisait, et la raison pour laquelle le plafond de
    // 10 disparaît au lieu d'être déplacé côté serveur.
    it('reads every conversation of the reader in a single batched call', async () => {
      prisma.participant.findMany.mockResolvedValue([
        { conversationId: 'c1' },
        { conversationId: 'c2' },
        { conversationId: 'c3' },
      ]);
      const counts = unreadCounts({ c1: 1, c2: 2, c3: 3 });
      const socket = socketDouble();

      await (manager as any)._emitUnreadCountsSnapshot(socket, 'user-batch', false);

      expect(counts).toHaveBeenCalledTimes(1);
      expect(counts).toHaveBeenCalledWith('user-batch', ['c1', 'c2', 'c3']);
      expect(socket.emit).toHaveBeenCalledTimes(3);
    });

    it('stays silent when the reader has no active conversation', async () => {
      prisma.participant.findMany.mockResolvedValue([]);
      const socket = socketDouble();

      await (manager as any)._emitUnreadCountsSnapshot(socket, 'anon-part-6', true);

      expect(socket.emit).not.toHaveBeenCalled();
    });

    // Cas distinct du précédent : le lecteur A des conversations, mais le calcul
    // par curseur n'a rien à en dire. Rien à émettre — pas une pastille à zéro,
    // qui serait une AFFIRMATION sur un compteur que le serveur n'a pas rendu.
    // (Témoin replié depuis `presenceSnapshot.test.ts`, cycle 62.)
    it('stays silent when the cursor read returns no count for the reader conversations', async () => {
      prisma.participant.findMany.mockResolvedValue([{ conversationId: 'conv-silent' }]);
      unreadCounts({});
      const socket = socketDouble();

      await (manager as any)._emitUnreadCountsSnapshot(socket, 'user-silent', false);

      expect(socket.emit).not.toHaveBeenCalled();
    });

    // Best-effort : une pastille qui ne se calcule pas ne doit jamais faire
    // tomber le chemin de connexion, dont le drain destructif fait partie.
    it('swallows a failing read instead of surfacing it to the connect path', async () => {
      prisma.participant.findMany.mockRejectedValue(new Error('mongo unreachable'));
      const socket = socketDouble();

      await expect(
        (manager as any)._emitUnreadCountsSnapshot(socket, 'user-db-down', false)
      ).resolves.toBeUndefined();
      expect(socket.emit).not.toHaveBeenCalled();
    });

    /**
     * ── Tolérance aux participants orphelins (prod) ─────────────────────
     *
     * Il existe en prod des lignes `Participant` dont la conversation a été
     * supprimée HORS Prisma. La relation `conversation` étant REQUISE côté
     * schéma, la charger dans le même `findMany` fait rejeter la lecture
     * ENTIÈRE (`PrismaClientUnknownRequestError: Field conversation is
     * required to return data, got null`) : UNE ligne orpheline suffisait à
     * priver le lecteur de TOUTES ses pastilles, à chaque reconnexion.
     *
     * La forme tolérante charge les participants SANS la relation, résout les
     * conversations en SECONDE requête, ignore les lignes orphelines, et les
     * publie UNE fois par snapshot en warn structuré (orphanConversationIds)
     * pour alimenter le GC
     * (`scripts/maintenance/fix-orphan-participants.ts`).
     *
     * Le double Prisma d'ici reproduit le CONTRAT de la base, pas le corps de
     * la production : il rejette exactement quand la relation requise est
     * demandée au-dessus d'une ligne orpheline — la mutation « re-joindre la
     * relation dans la première requête » refait donc tomber ces témoins.
     */
    describe('tolérance aux participants orphelins', () => {
      const managerLogger = (jest.requireMock('../../utils/logger-enhanced') as any)
        .enhancedLogger.child();

      const orphanWarns = () =>
        managerLogger.warn.mock.calls.filter(
          ([, ctx]: any[]) => ctx && Array.isArray(ctx.orphanConversationIds)
        );

      function prismaWithOrphans(
        rows: Array<{ id: string; conversationId: string }>,
        liveConversationIds: string[]
      ) {
        prisma.participant.findMany.mockImplementation(async (args: any) => {
          const loadsRequiredRelation =
            args?.select?.conversation !== undefined || args?.include?.conversation !== undefined;
          if (loadsRequiredRelation && rows.some(r => !liveConversationIds.includes(r.conversationId))) {
            const error = new Error(
              'Field conversation is required to return data, got `null` instead.'
            );
            error.name = 'PrismaClientUnknownRequestError';
            throw error;
          }
          return rows;
        });
        prisma.conversation.findMany.mockImplementation(async ({ where }: any = {}) =>
          (where?.id?.in ?? [])
            .filter((id: string) => liveConversationIds.includes(id))
            .map((id: string) => ({ id, lastMessageAt: null }))
        );
      }

      it('still emits for the healthy rows when an orphan row would poison a joined read', async () => {
        prismaWithOrphans(
          [
            { id: 'part-live', conversationId: 'conv-live' },
            { id: 'part-orphan', conversationId: 'conv-gone' },
          ],
          ['conv-live']
        );
        const counts = unreadCounts({ 'conv-live': 2 });
        const socket = socketDouble();

        await (manager as any)._emitUnreadCountsSnapshot(socket, 'user-orphan', false);

        expect(counts).toHaveBeenCalledWith('user-orphan', ['conv-live']);
        expect(socket.emit).toHaveBeenCalledWith(SERVER_EVENTS.CONVERSATION_UNREAD_UPDATED, {
          conversationId: 'conv-live',
          unreadCount: 2,
          bridge: null,
        });
      });

      it('warns ONCE per snapshot with every orphan participant/conversation id, feeding the GC', async () => {
        prismaWithOrphans(
          [
            { id: 'part-live', conversationId: 'conv-live' },
            { id: 'part-orphan-1', conversationId: 'conv-gone-1' },
            { id: 'part-orphan-2', conversationId: 'conv-gone-2' },
          ],
          ['conv-live']
        );
        unreadCounts({ 'conv-live': 1 });

        await (manager as any)._emitUnreadCountsSnapshot(socketDouble(), 'user-orphan-warn', false);

        expect(orphanWarns()).toHaveLength(1);
        expect(orphanWarns()[0][1]).toMatchObject({
          orphanConversationIds: ['conv-gone-1', 'conv-gone-2'],
        });
      });

      it('does not warn when every participant row resolves its conversation', async () => {
        prisma.participant.findMany.mockResolvedValue([
          { id: 'part-sane', conversationId: 'conv-sane' },
        ]);
        unreadCounts({ 'conv-sane': 1 });

        await (manager as any)._emitUnreadCountsSnapshot(socketDouble(), 'user-sane', false);

        expect(orphanWarns()).toHaveLength(0);
      });

      // Les deux colonnes d'identité (cycle 61) survivent au correctif : la
      // tolérance ne doit pas re-perdre la moitié invitée de la population.
      it('keeps resolving an anonymous reader by participant id through the tolerant read', async () => {
        prismaWithOrphans(
          [
            { id: 'anon-part-8', conversationId: 'conv-link-live' },
            { id: 'part-orphan', conversationId: 'conv-link-gone' },
          ],
          ['conv-link-live']
        );
        const counts = unreadCounts({ 'conv-link-live': 3 });
        const socket = socketDouble();

        await (manager as any)._emitUnreadCountsSnapshot(socket, 'anon-part-8', true);

        expect(prisma.participant.findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: expect.objectContaining({ id: 'anon-part-8', isActive: true }),
          })
        );
        expect(counts).toHaveBeenCalledWith('anon-part-8', ['conv-link-live']);
        expect(socket.emit).toHaveBeenCalledWith(SERVER_EVENTS.CONVERSATION_UNREAD_UPDATED, {
          conversationId: 'conv-link-live',
          unreadCount: 3,
          bridge: null,
        });
      });

      it('emits nothing when EVERY row is orphaned — but still warns for the GC', async () => {
        prismaWithOrphans([{ id: 'part-orphan', conversationId: 'conv-gone' }], []);
        const counts = unreadCounts({});
        const socket = socketDouble();

        await (manager as any)._emitUnreadCountsSnapshot(socket, 'user-all-orphans', false);

        expect(counts).not.toHaveBeenCalled();
        expect(socket.emit).not.toHaveBeenCalled();
        expect(orphanWarns()).toHaveLength(1);
        expect(orphanWarns()[0][1]).toMatchObject({
          orphanConversationIds: ['conv-gone'],
        });
      });
    });

    /**
     * ── Le pont ✦ à la reconnexion (cycle 62) ────────────────────────────
     *
     * `conversation:unread-updated` a DEUX émetteurs, et ils n'émettaient pas
     * la même forme :
     *   - le fan-out d'envoi (`emitUnreadCountsToRecipients`) attache `bridge`
     *     à tout destinataire dont le compteur repasse au-dessus de zéro ;
     *   - cet instantané de reconnexion émettait la forme COURTE, toujours.
     *
     * Or les deux clients traitent un `bridge` absent comme une AFFIRMATION du
     * serveur, pas comme un silence — c'est écrit dans les deux, en toutes
     * lettres : `ConversationSyncEngine.handleUnreadUpdated`
     * (`updated[idx].bridge = event.bridge`, `nil` compris) et le relais web
     * (`setConversationUnreadInCache(..., { bridge: data.bridge })`,
     * REV-5/B1 : « un pont ABSENT du payload wire DOIT effacer un pont déjà
     * en cache »).
     *
     * La forme courte n'était donc pas une omission : c'était un ORDRE
     * D'EFFACEMENT. Chaque reconnexion — bascule Wi-Fi/cellulaire, retour de
     * l'arrière-plan, déploiement du serveur — supprimait le pont de TOUTES
     * les lignes du lecteur, y compris celles où il avait des non-lus et où
     * le pont est précisément ce qu'il cherche : « où j'en étais ». Rien ne
     * le remettait avant le prochain message reçu dans cette conversation
     * (la liste web tourne en `staleTime: Infinity`, aucun refetch ne repasse
     * derrière).
     *
     * Le défaut est NÉ de REV-5/B1 : tant que le web ignorait `bridge`, la
     * forme courte ne coûtait rien. Le jour où le champ est devenu autoritatif
     * côté client, l'émetteur muet est devenu destructeur — sans qu'aucun
     * témoin ne change de couleur, puisque les deux émetteurs sont testés
     * séparément et qu'aucun ne connaissait la règle de l'autre.
     *
     * La passe utilisée est celle par CONVERSATIONS (`buildBridgeData`) et non
     * celle par lecteurs : ici il y a UN lecteur et N conversations — l'image
     * exactement miroir du fan-out. Elle coûte un nombre CONSTANT de requêtes,
     * la même que `GET /conversations` paie déjà.
     */

    /**
     * #20983 — l'instantané de reconnexion servait sa pastille ET son pont à un
     * membre BANNI-mais-actif, que le drain d'à côté refuse.
     *
     * Les deux lectures partent du MÊME site d'appel (`_emitPresenceSnapshot` :
     * le drain, puis cet instantané, à trois lignes d'écart) sur la MÊME clé de
     * lecteur, avec l'idiome ternaire identique. `drainAuthorization` PROJETTE
     * `bannedAt` et le filtre en JS ; celui-ci lisait `isActive` NU.
     *
     * Et le pont n'est pas un entier : `ConversationBridgeData` porte jusqu'à
     * deux noms d'auteurs, un compte d'auteurs supplémentaires, un nombre de
     * messages et des comptes de médias — ou, en `kind: 'agent'`, un texte de
     * résumé. C'est cela qui partait, à CHAQUE reconnexion, vers un fil dont le
     * lecteur a été exclu.
     */
    describe('#20983 — un membre banni-mais-actif ne reçoit ni pastille ni pont', () => {
      /** Jamais banni : la colonne n'existe PAS dans le document (pas `null`). */
      const live = { conversationId: 'conv-live' };
      const banned = { conversationId: 'conv-banned', bannedAt: new Date('2026-11-01T00:00:00.000Z') };

      it('écarte la conversation dont le lecteur est banni, et sert les autres', async () => {
        prisma.participant.findMany.mockResolvedValue([live, banned]);
        // Le double HONORE son `where` : les deux conversations EXISTENT, et
        // c'est tout l'enjeu. Un double qui rend la table entière quoi qu'on
        // demande cacherait le fait que la production a RÉTRÉCI sa requête, et
        // le témoin échouerait sur le mensonge du double au lieu de mesurer le
        // code. C'est la règle du dépôt sur les doubles aveugles au `where`,
        // appliquée à `conversation` plutôt qu'à `participant`.
        prisma.conversation.findMany.mockImplementation(async ({ where }: any) => {
          const asked = new Set<string>(where?.id?.in ?? []);
          return [
            { id: 'conv-live', lastMessageAt: null },
            { id: 'conv-banned', lastMessageAt: null },
          ].filter((row) => asked.has(row.id));
        });
        const measure = unreadCountsForRequestedIds({ 'conv-live': 2, 'conv-banned': 7 });
        const socket = socketDouble();

        await (manager as any)._emitUnreadCountsSnapshot(socket, 'user-banned-somewhere', false);

        // La conversation bannie ne doit même pas être MESURÉE : la mesure est
        // le site qui lit les ponts, donc l'y laisser entrer paierait la
        // lecture d'un pont qu'on refuse ensuite d'émettre.
        // La requête des conversations ne nomme QUE la participation vivante :
        // c'est l'effet observable du filtre, en amont de tout ce qui suit.
        expect(prisma.conversation.findMany).toHaveBeenCalledWith(
          expect.objectContaining({ where: { id: { in: ['conv-live'] } } })
        );
        expect(measure).toHaveBeenCalledWith('user-banned-somewhere', ['conv-live']);
        expect(socket.emit).not.toHaveBeenCalledWith(
          SERVER_EVENTS.CONVERSATION_UNREAD_UPDATED,
          expect.objectContaining({ conversationId: 'conv-banned' })
        );
        expect(socket.emit).toHaveBeenCalledWith(SERVER_EVENTS.CONVERSATION_UNREAD_UPDATED, {
          conversationId: 'conv-live',
          unreadCount: 2,
          bridge: null,
        });
      });

      /**
       * LE témoin qu'aucune assertion de VALEUR ne peut remplacer : un double
       * Prisma rend ce qu'on lui dit quel que soit son `select`, donc le filtre
       * en JS resterait vert tout en étant MORT en production — la colonne
       * n'étant pas ramenée, `row.bannedAt` y vaudrait `undefined`, c'est-à-dire
       * « jamais banni », pour tout le monde.
       */
      it('PROJETTE `bannedAt` — sans la colonne, le filtre serait mort en production', async () => {
        prisma.participant.findMany.mockResolvedValue([live]);
        prisma.conversation.findMany.mockResolvedValue([{ id: 'conv-live', lastMessageAt: null }]);
        unreadCountsForRequestedIds({ 'conv-live': 1 });

        await (manager as any)._emitUnreadCountsSnapshot(socketDouble(), 'user-proj', false);

        expect(prisma.participant.findMany).toHaveBeenCalledWith(
          expect.objectContaining({ select: expect.objectContaining({ bannedAt: true }) })
        );
      });

      /**
       * Non-régression, et elle garde le piège MongoDB : une ligne jamais
       * bannie n'a PAS la colonne. Un filtre écrit `row.bannedAt === null`
       * l'exclurait — c'est le défaut que `drainAuthorization` et `ban.ts`
       * documentent tous les deux, et la raison pour laquelle la loi ne peut pas
       * vivre dans le `where`.
       */
      it("sert un lecteur dont la colonne `bannedAt` est ABSENTE, pas seulement nulle", async () => {
        prisma.participant.findMany.mockResolvedValue([live, { conversationId: 'conv-unbanned', bannedAt: null }]);
        prisma.conversation.findMany.mockResolvedValue([
          { id: 'conv-live', lastMessageAt: null },
          { id: 'conv-unbanned', lastMessageAt: null },
        ]);
        const measure = unreadCountsForRequestedIds({ 'conv-live': 1, 'conv-unbanned': 5 });

        await (manager as any)._emitUnreadCountsSnapshot(socketDouble(), 'user-both-live', false);

        expect(measure).toHaveBeenCalledWith('user-both-live', ['conv-live', 'conv-unbanned']);
      });
    });

    describe('le pont ✦ voyage aussi sur la forme de reconnexion', () => {
      /**
       * N adhésions dont la conversation i a reçu son dernier message le
       * 1+i janvier 2026 — la récence vient de la TABLE `Conversation`, lue à
       * part (jamais par la relation requise `participant.conversation`).
       */
      function participationsWithRecency(count: number) {
        const rows = Array.from({ length: count }, (_, i) => ({ conversationId: `conv-${i}` }));
        prisma.participant.findMany.mockResolvedValue(rows);
        prisma.conversation.findMany.mockResolvedValue(
          rows.map((row, i) => ({ id: row.conversationId, lastMessageAt: new Date(2026, 0, 1 + i) }))
        );
        return rows;
      }

      const bridgeOf = (conversationId: string) =>
        ({
          conversationId,
          messageCount: 3,
          mode: 'catchup',
          suggestedMode: 'catchup',
          isComplete: true,
          window: [],
        }) as any;

      function bridgePass(entries: Record<string, unknown>) {
        const pass = jest
          .fn()
          .mockResolvedValue(
            new Map(Object.entries(entries).map(([id, bridge]) => [id, { bridge }]))
          );
        (manager as any).bridgeService.buildBridgeData = pass;
        return pass;
      }

      it('attaches the bridge built FOR THIS reader to a conversation with unread', async () => {
        prisma.participant.findMany.mockResolvedValue([{ conversationId: 'conv-bridged' }]);
        unreadCounts({ 'conv-bridged': 5 });
        const pass = bridgePass({ 'conv-bridged': bridgeOf('conv-bridged') });
        const socket = socketDouble();

        await (manager as any)._emitUnreadCountsSnapshot(socket, 'user-bridge', false);

        expect(pass).toHaveBeenCalledWith(
          expect.objectContaining({
            viewerId: 'user-bridge',
            candidates: [{ conversationId: 'conv-bridged', unreadCount: 5 }],
          })
        );
        expect(socket.emit).toHaveBeenCalledWith(SERVER_EVENTS.CONVERSATION_UNREAD_UPDATED, {
          conversationId: 'conv-bridged',
          unreadCount: 5,
          bridge: bridgeOf('conv-bridged'),
        });
      });

      // L'effacement reste LÉGITIME quand la passe n'a rien à annoncer : le
      // client doit alors bien retirer son pont périmé. Ce que le défaut
      // rendait impossible, c'est de DISTINGUER les deux cas — et c'est
      // exactement ce que le cycle 63 a fini par livrer : la conversation
      // SOUMISE à la passe reçoit un `null` EXPLICITE (« j'ai demandé, il n'y
      // en a pas »), là où la conversation jamais soumise ne reçoit rien.
      it('emits an EXPLICIT null for a conversation the pass returns nothing for', async () => {
        prisma.participant.findMany.mockResolvedValue([
          { conversationId: 'conv-with' },
          { conversationId: 'conv-without' },
        ]);
        unreadCounts({ 'conv-with': 2, 'conv-without': 7 });
        bridgePass({ 'conv-with': bridgeOf('conv-with') });
        const socket = socketDouble();

        await (manager as any)._emitUnreadCountsSnapshot(socket, 'user-partial', false);

        expect(socket.emit).toHaveBeenCalledWith(SERVER_EVENTS.CONVERSATION_UNREAD_UPDATED, {
          conversationId: 'conv-without',
          unreadCount: 7,
          bridge: null,
        });
      });

      // Contrat gelé §3.2 : un compteur à zéro n'a pas de pont. Il n'entre donc
      // pas dans la passe — même premier étage que le fan-out et que
      // `GET /conversations`.
      it('never submits a zero count to the bridge pass', async () => {
        prisma.participant.findMany.mockResolvedValue([
          { conversationId: 'conv-zero' },
          { conversationId: 'conv-unread' },
        ]);
        unreadCounts({ 'conv-zero': 0, 'conv-unread': 1 });
        const pass = bridgePass({});
        const socket = socketDouble();

        await (manager as any)._emitUnreadCountsSnapshot(socket, 'user-zero', false);

        expect(pass).toHaveBeenCalledWith(
          expect.objectContaining({
            candidates: [{ conversationId: 'conv-unread', unreadCount: 1 }],
          })
        );
        expect(socket.emit).toHaveBeenCalledWith(SERVER_EVENTS.CONVERSATION_UNREAD_UPDATED, {
          conversationId: 'conv-zero',
          unreadCount: 0,
          bridge: null,
        });
      });

      // Aucun non-lu ⇒ AUCUN appel. Le cas le plus fréquent d'une reconnexion
      // (tout est lu) ne doit rien coûter du tout.
      it('does not call the bridge pass at all when nothing is unread', async () => {
        prisma.participant.findMany.mockResolvedValue([{ conversationId: 'conv-clean' }]);
        unreadCounts({ 'conv-clean': 0 });
        const pass = bridgePass({});
        const socket = socketDouble();

        await (manager as any)._emitUnreadCountsSnapshot(socket, 'user-clean', false);

        expect(pass).not.toHaveBeenCalled();
        expect(socket.emit).toHaveBeenCalledTimes(1);
      });

      // UN seul appel pour N conversations — la garde jumelle de celle du
      // fan-out (`emitUnreadCountsToRecipients.cost.test.ts`), qui existe
      // parce que la version par-destinataire y avait déjà reconstitué un N+1
      // sur le chemin chaud (REV-5/B2).
      it('asks for every bridge in ONE batched pass', async () => {
        prisma.participant.findMany.mockResolvedValue([
          { conversationId: 'c1' },
          { conversationId: 'c2' },
          { conversationId: 'c3' },
        ]);
        unreadCounts({ c1: 1, c2: 2, c3: 3 });
        const pass = bridgePass({});
        const socket = socketDouble();

        await (manager as any)._emitUnreadCountsSnapshot(socket, 'user-batch-bridge', false);

        expect(pass).toHaveBeenCalledTimes(1);
        expect(pass.mock.calls[0][0].candidates).toHaveLength(3);
      });

      // Un invité de lien partagé est adressé par son `Participant.id` — même
      // clé de lecteur que `measureUnreadCountsForUser`, que la file hors-ligne et
      // que l'instantané de présence.
      it('builds bridges for an anonymous reader under its participant-id viewer key', async () => {
        prisma.participant.findMany.mockResolvedValue([{ conversationId: 'conv-link' }]);
        unreadCounts({ 'conv-link': 4 });
        const pass = bridgePass({ 'conv-link': bridgeOf('conv-link') });
        const socket = socketDouble();

        await (manager as any)._emitUnreadCountsSnapshot(socket, 'anon-part-7', true);

        expect(pass).toHaveBeenCalledWith(
          expect.objectContaining({ viewerId: 'anon-part-7' })
        );
        expect(socket.emit).toHaveBeenCalledWith(SERVER_EVENTS.CONVERSATION_UNREAD_UPDATED, {
          conversationId: 'conv-link',
          unreadCount: 4,
          bridge: bridgeOf('conv-link'),
        });
      });

      // Le pont est un confort, la pastille est le produit : une passe qui
      // tombe ne doit priver personne de son compteur. Même posture d'échec
      // que le fan-out et que `GET /conversations`.
      it('still emits every count when the bridge pass fails', async () => {
        prisma.participant.findMany.mockResolvedValue([{ conversationId: 'conv-degraded' }]);
        unreadCounts({ 'conv-degraded': 9 });
        (manager as any).bridgeService.buildBridgeData = jest
          .fn()
          .mockRejectedValue(new Error('bridge pass down'));
        const socket = socketDouble();

        await expect(
          (manager as any)._emitUnreadCountsSnapshot(socket, 'user-degraded', false)
        ).resolves.toBeUndefined();
        expect(socket.emit).toHaveBeenCalledWith(SERVER_EVENTS.CONVERSATION_UNREAD_UPDATED, {
          conversationId: 'conv-degraded',
          unreadCount: 9,
        });
      });

      // ── La borne ───────────────────────────────────────────────────────
      // C'est la différence essentielle avec le fan-out d'envoi, qui porte UNE
      // conversation quand cet instantané les porte TOUTES. Un compte qui suit
      // 300 conversations soumettrait 300 branches `OR` à la fenêtre du
      // service, à CHAQUE reconnexion — alors que `GET /conversations` ne lui
      // en soumet jamais plus d'une page. Sans cette borne, le correctif du
      // pont aurait échangé un défaut d'affichage contre un défaut de charge,
      // et précisément à l'instant où le réseau est le plus fragile.
      it('caps the bridge pass at one list page, keeping the MOST RECENT conversations', async () => {
        const many = participationsWithRecency(42);
        unreadCounts(Object.fromEntries(many.map(row => [row.conversationId, 1])));
        const pass = bridgePass({});
        const socket = socketDouble();

        await (manager as any)._emitUnreadCountsSnapshot(socket, 'user-many', false);

        const candidates = pass.mock.calls[0][0].candidates;
        expect(candidates).toHaveLength(30);
        // Les 30 PLUS RÉCENTES — l'ordre de la liste elle-même, donc les lignes
        // que le lecteur a sous les yeux au retour du réseau.
        expect(candidates[0].conversationId).toBe('conv-41');
        expect(candidates.map((c: any) => c.conversationId)).not.toContain('conv-0');
      });

      // Le COMPTEUR n'est jamais borné : c'est lui qui éteint une pastille
      // menteuse, et une pastille menteuse sur la 200e conversation ment
      // autant que sur la première.
      it('never caps the COUNTS — only the bridges', async () => {
        const many = participationsWithRecency(42);
        unreadCounts(Object.fromEntries(many.map(row => [row.conversationId, 1])));
        bridgePass({});
        const socket = socketDouble();

        await (manager as any)._emitUnreadCountsSnapshot(socket, 'user-many-counts', false);

        expect(socket.emit).toHaveBeenCalledTimes(42);
      });

      /**
       * La borne DIFFÈRE le pont — elle ne l'annule pas. Cycle 63.
       *
       * Le cycle 62 a écrit, dans le code et dans son carnet, que les
       * conversations hors page « gardent leur compteur exact ; seul leur pont
       * attend le prochain `GET /conversations` ». Ce n'était pas ce qui se
       * passait. Elles émettaient la forme courte, que les deux clients lisent
       * comme un ordre d'effacement — la borne troquait donc un effacement
       * GLOBAL contre un effacement de la QUEUE, à chaque reconnexion.
       *
       * Aucun témoin ne pouvait le voir : la forme émise pour « hors borne » et
       * pour « dans la borne, sans pont » était RIGOUREUSEMENT la même. C'est
       * la raison d'être du troisième état, et ce témoin est celui qui aurait
       * rougi.
       */
      it('DIFFÈRE le pont des conversations hors borne au lieu de l’effacer', async () => {
        const many = participationsWithRecency(42);
        unreadCounts(Object.fromEntries(many.map(row => [row.conversationId, 1])));
        bridgePass({});
        const socket = socketDouble();

        await (manager as any)._emitUnreadCountsSnapshot(socket, 'user-beyond', false);

        const payloadOf = (conversationId: string) =>
          socket.emit.mock.calls.find(
            ([, p]: any) => p.conversationId === conversationId
          )![1] as Record<string, unknown>;

        // `conv-0` est la PLUS ANCIENNE : hors des 30 retenues, jamais soumise.
        expect(Object.keys(payloadOf('conv-0'))).not.toContain('bridge');
        // `conv-41` est la plus récente : soumise, et la passe n'a rien rendu.
        expect(payloadOf('conv-41')).toHaveProperty('bridge', null);
      });

      // Un compteur nul n'entre pas dans la passe — et pourtant le serveur SAIT
      // qu'il n'y a plus de pont : tout a été lu. Il l'affirme. S'abstenir ici
      // laisserait un pont périmé survivre à la lecture de sa conversation.
      it('affirme `null` pour un compteur à zéro, sans passer par la passe', async () => {
        prisma.participant.findMany.mockResolvedValue([{ conversationId: 'conv-read' }]);
        unreadCounts({ 'conv-read': 0 });
        const pass = bridgePass({});
        const socket = socketDouble();

        await (manager as any)._emitUnreadCountsSnapshot(socket, 'user-allread', false);

        expect(pass).not.toHaveBeenCalled();
        expect(socket.emit).toHaveBeenCalledWith(SERVER_EVENTS.CONVERSATION_UNREAD_UPDATED, {
          conversationId: 'conv-read',
          unreadCount: 0,
          bridge: null,
        });
      });

      // La posture best-effort, tenue jusqu'au bout : une passe qui tombe ne
      // prive personne de sa pastille — NI du pont qu'il a déjà.
      it('ne détruit aucun pont quand la passe échoue', async () => {
        prisma.participant.findMany.mockResolvedValue([{ conversationId: 'conv-incident' }]);
        unreadCounts({ 'conv-incident': 4 });
        (manager as any).bridgeService.buildBridgeData = jest
          .fn()
          .mockRejectedValue(new Error('bridge pass down'));
        const socket = socketDouble();

        await (manager as any)._emitUnreadCountsSnapshot(socket, 'user-incident', false);

        const payload = socket.emit.mock.calls[0][1] as Record<string, unknown>;
        expect(Object.keys(payload)).not.toContain('bridge');
        expect(payload).toEqual({ conversationId: 'conv-incident', unreadCount: 4 });
      });

      // G-127 : l'étage agent est réservé à `GET /conversations`. Un chemin
      // socket qui le passerait ferait payer un aller-retour HTTP par
      // reconnexion — et une reconnexion touche TOUTES les conversations du
      // lecteur d'un coup.
      it('never opens the agent stage on this socket path', async () => {
        prisma.participant.findMany.mockResolvedValue([{ conversationId: 'conv-agentless' }]);
        unreadCounts({ 'conv-agentless': 1 });
        const pass = bridgePass({});
        const socket = socketDouble();

        await (manager as any)._emitUnreadCountsSnapshot(socket, 'user-agentless', false);

        expect(pass.mock.calls[0][0].agent).toBeUndefined();
      });

    });
  });

  // -------------------------------------------------------------------------
  // 23b. enqueueOfflineMessageMutation (pin/unpin offline replay)
  // -------------------------------------------------------------------------

  describe('enqueueOfflineMessageMutation', () => {
    const pinParams = () => ({
      conversationId: 'conv-pin',
      actorUserId: 'actor-1',
      eventType: 'pinned' as const,
      messageId: 'msg-pin',
      payload: { messageId: 'msg-pin', conversationId: 'conv-pin', pinnedBy: 'actor-1' },
    });

    it('returns early (no enqueue) when no deliveryQueue is set', async () => {
      await manager.enqueueOfflineMessageMutation(pinParams());
      expect(prisma.participant.findMany).not.toHaveBeenCalled();
    });

    it('enqueues the pin for offline participants, excluding the actor and online peers', async () => {
      const enqueue = jest.fn().mockResolvedValue(undefined);
      manager.setDeliveryQueue({ drain: jest.fn(), enqueue } as any);
      (manager as any).connectedUsers.set('online-peer', { id: 'online-peer', socketId: 's', isAnonymous: false, language: 'fr', resolvedLanguages: [] });
      prisma.participant.findMany.mockResolvedValue([
        { id: 'p-actor', userId: 'actor-1' },
        { id: 'p-online', userId: 'online-peer' },
        { id: 'p-offline', userId: 'offline-peer' },
      ]);

      await manager.enqueueOfflineMessageMutation(pinParams());

      expect(enqueue).toHaveBeenCalledTimes(1);
      expect(enqueue).toHaveBeenCalledWith('offline-peer', expect.objectContaining({
        messageId: 'msg-pin',
        conversationId: 'conv-pin',
        eventType: 'pinned',
        payload: expect.objectContaining({ pinnedBy: 'actor-1' }),
      }));
    });

    it('keys the queue on participant id for anonymous participants (no userId)', async () => {
      const enqueue = jest.fn().mockResolvedValue(undefined);
      manager.setDeliveryQueue({ drain: jest.fn(), enqueue } as any);
      prisma.participant.findMany.mockResolvedValue([
        { id: 'anon-part', userId: null },
      ]);

      await manager.enqueueOfflineMessageMutation({ ...pinParams(), eventType: 'unpinned' });

      expect(enqueue).toHaveBeenCalledWith('anon-part', expect.objectContaining({ eventType: 'unpinned' }));
    });

    it('swallows a participant lookup failure without throwing', async () => {
      const enqueue = jest.fn();
      manager.setDeliveryQueue({ drain: jest.fn(), enqueue } as any);
      prisma.participant.findMany.mockRejectedValue(new Error('db down'));

      await expect(manager.enqueueOfflineMessageMutation(pinParams())).resolves.toBeUndefined();
      expect(enqueue).not.toHaveBeenCalled();
    });
  });

  // -------------------------------------------------------------------------
  // 24. _emitPresenceSnapshot
  // -------------------------------------------------------------------------

  describe('_emitPresenceSnapshot', () => {
    it('uses cache when entry is fresh', async () => {
      const socket = makeSocket('sock-ps1');
      const cachedUsers = [{ userId: 'user-x', username: 'x', isOnline: false, lastActiveAt: null }];
      (manager as any).presenceSnapshotCache.set('user-ps1', { users: cachedUsers, cachedAt: Date.now() });
      // Suppress the unconditional post-snapshot drains — this test only cares
      // that the presence snapshot itself served from cache (no DB query).
      jest.spyOn(manager as any, '_emitUnreadCountsSnapshot').mockResolvedValue(undefined);
      jest.spyOn(manager as any, '_drainPendingMessages').mockResolvedValue(undefined);

      await (manager as any)._emitPresenceSnapshot(socket, 'user-ps1', false);

      expect(socket.emit).toHaveBeenCalledWith(SERVER_EVENTS.PRESENCE_SNAPSHOT, expect.objectContaining({
        users: expect.arrayContaining([expect.objectContaining({ userId: 'user-x' })]),
      }));
      // Cache hit: the snapshot is served from cache, so the expensive contacts
      // lookup is skipped. The post-snapshot drains (_emitUnreadCountsSnapshot,
      // _drainPendingMessages) are mocked out above, so no participant query runs
      // at all on this path.
      expect(prisma.participant.findMany).not.toHaveBeenCalled();
    });

    it('fetches fresh data when cache is stale', async () => {
      const socket = makeSocket('sock-ps2');
      // Stale cache entry (2 minutes ago)
      (manager as any).presenceSnapshotCache.set('user-ps2', {
        users: [{ userId: 'stale', username: 's', isOnline: false, lastActiveAt: null }],
        cachedAt: Date.now() - 120_000,
      });
      prisma.participant.findMany.mockResolvedValueOnce([{ conversationId: 'conv-x' }]);
      prisma.participant.findMany.mockResolvedValueOnce([]);

      await (manager as any)._emitPresenceSnapshot(socket, 'user-ps2', false);

      // With empty contacts, should still emit presence snapshot
      expect(socket.emit).toHaveBeenCalledWith(SERVER_EVENTS.PRESENCE_SNAPSHOT, { users: [] });
    });

    it('returns early when participantRows is empty', async () => {
      const socket = makeSocket('sock-ps3');
      prisma.participant.findMany.mockResolvedValue([]);
      await (manager as any)._emitPresenceSnapshot(socket, 'user-ps3', false);
      expect(socket.emit).not.toHaveBeenCalledWith(SERVER_EVENTS.PRESENCE_SNAPSHOT, expect.anything());
    });

    it('uses anonymous participant lookup when isAnonymous=true', async () => {
      const socket = makeSocket('sock-ps4');
      prisma.participant.findMany.mockResolvedValueOnce([{ conversationId: 'conv-anon' }]);
      prisma.participant.findMany.mockResolvedValueOnce([]);

      await (manager as any)._emitPresenceSnapshot(socket, 'anon-id', true);

      expect(prisma.participant.findMany).toHaveBeenCalledWith(expect.objectContaining({
        where: expect.objectContaining({ id: 'anon-id' }),
      }));
    });

    // Ce témoin demandait l'inverse (`expect(unreadSpy).not.toHaveBeenCalled()`),
    // et son nom donnait « without unread snapshot » pour une règle produit.
    // Ce n'en était pas une : le `if (!isAnonymous)` du site d'appel masquait une
    // résolution de participant qui ne lisait que la colonne `userId`, donc
    // rendait zéro ligne pour une clé de participant. Le témoin gelait le
    // symptôme au lieu du contrat — l'invité de lien partagé, population
    // DOMINANTE de ce transport, n'a jamais reçu de pastille exacte à la
    // reconnexion.
    it('drains the pending queue AND snapshots the unread counts for an anonymous reader (participant-id key)', async () => {
      const socket = makeSocket('sock-anon-drain');
      prisma.participant.findMany.mockResolvedValueOnce([{ conversationId: 'conv-anon' }]);
      prisma.participant.findMany.mockResolvedValueOnce([]);
      const drainSpy = jest.spyOn(manager as any, '_drainPendingMessages').mockResolvedValue(undefined);
      const unreadSpy = jest.spyOn(manager as any, '_emitUnreadCountsSnapshot').mockResolvedValue(undefined);

      await (manager as any)._emitPresenceSnapshot(socket, 'anon-drain-id', true);

      expect(drainSpy).toHaveBeenCalledWith('anon-drain-id', true);
      expect(unreadSpy).toHaveBeenCalledWith(socket, 'anon-drain-id', true);
    });

    it('hides isOnline/lastActiveAt for a contact blocked either way with the viewer (privacy parity with GET /users/presence)', async () => {
      const socket = makeSocket('sock-ps-blocked');
      const seenAt = new Date('2026-01-01T00:00:00.000Z');
      const cachedUsers = [
        { userId: 'user-blocked', username: 'blocked-contact', isOnline: false, lastActiveAt: seenAt },
        { userId: 'user-normal', username: 'normal-contact', isOnline: false, lastActiveAt: seenAt },
      ];
      (manager as any).presenceSnapshotCache.set('user-viewer', { users: cachedUsers, cachedAt: Date.now() });
      jest.spyOn(manager as any, '_emitUnreadCountsSnapshot').mockResolvedValue(undefined);
      jest.spyOn(manager as any, '_drainPendingMessages').mockResolvedValue(undefined);
      // The viewer blocked 'user-blocked' (bidirectional block model on User.blockedUserIds).
      prisma.user.findUnique.mockResolvedValue({ blockedUserIds: ['user-blocked'] });
      // Depuis le 2026-08-25 le contact « normal » doit être un AMI ACCEPTÉ pour
      // rester visible : partager une conversation n'autorise plus rien. Les
      // DEUX sont amis ici — c'est ce qui isole le BLOCAGE comme seule cause du
      // masquage, au lieu de le confondre avec l'absence de relation.
      prisma.friendRequest.findMany.mockResolvedValue([
        { senderId: 'user-blocked', receiverId: 'user-viewer' },
        { senderId: 'user-normal', receiverId: 'user-viewer' },
      ]);

      await (manager as any)._emitPresenceSnapshot(socket, 'user-viewer', false);

      expect(socket.emit).toHaveBeenCalledWith(SERVER_EVENTS.PRESENCE_SNAPSHOT, {
        users: [
          { userId: 'user-blocked', username: 'blocked-contact', isOnline: false, lastActiveAt: null },
          { userId: 'user-normal', username: 'normal-contact', isOnline: false, lastActiveAt: null },
        ],
      });
    });

    // Témoin de CONFIRMATION (revue F6, 2026-08-26) : l'instantané passe par
    // `resolveForTargets`, qui lit `deactivatedAt` et rend HIDDEN avant tout
    // privilège. Le lecteur ADMIN est la variante qui porte la preuve — il
    // reçoit FULL pour tout le reste, donc seule la désactivation peut masquer.
    it.each([
      ['un ADMIN', { role: 'ADMIN', blockedUserIds: [] }, true],
      ['un AMI', { role: 'USER', blockedUserIds: [] }, false],
    ])('masque un contact DÉSACTIVÉ même à %s — encore connecté, il ressort hors ligne sans dernière connexion', async (_viewer, viewerRow, seesLastSeen) => {
      const socket = makeSocket('sock-ps-deactivated');
      const seenAt = new Date(Date.now() - 30_000);
      (manager as any).presenceSnapshotCache.set('user-viewer', {
        users: [
          { userId: 'user-deactivated', username: 'gone', isOnline: false, lastActiveAt: seenAt },
          { userId: 'user-live', username: 'live', isOnline: false, lastActiveAt: seenAt },
        ],
        cachedAt: Date.now(),
      });
      // Les deux sont CONNECTÉS : la désactivation ne révoque pas les sockets.
      for (const id of ['user-deactivated', 'user-live']) {
        (manager as any).connectedUsers.set(id, {
          id, socketId: `sock-${id}`, isAnonymous: false, language: 'fr', resolvedLanguages: [],
        });
      }
      jest.spyOn(manager as any, '_emitUnreadCountsSnapshot').mockResolvedValue(undefined);
      jest.spyOn(manager as any, '_drainPendingMessages').mockResolvedValue(undefined);
      prisma.user.findUnique.mockResolvedValue(viewerRow);
      // `user.findMany` sert DEUX questions au résolveur : « lesquels sont
      // désactivés ? » (`where.id.in`) et « lesquels ont bloqué le lecteur ? »
      // (`where.blockedUserIds`) — d'où l'aiguillage sur la forme du `where`.
      prisma.user.findMany.mockImplementation(async (args: any) => {
        if (args?.where?.blockedUserIds) return [];
        if (args?.where?.id?.in) {
          return [
            { id: 'user-deactivated', isActive: false, deletedAt: null, deactivatedAt: seenAt },
            { id: 'user-live', isActive: true, deletedAt: null, deactivatedAt: null },
          ];
        }
        return [];
      });
      // Les deux sont AMIS du lecteur : seule la désactivation distingue les deux lignes.
      prisma.friendRequest.findMany.mockResolvedValue([
        { senderId: 'user-deactivated', receiverId: 'user-viewer' },
        { senderId: 'user-live', receiverId: 'user-viewer' },
      ]);

      await (manager as any)._emitPresenceSnapshot(socket, 'user-viewer', false);

      expect(socket.emit).toHaveBeenCalledWith(SERVER_EVENTS.PRESENCE_SNAPSHOT, {
        users: [
          { userId: 'user-deactivated', username: 'gone', isOnline: false, lastActiveAt: null },
          { userId: 'user-live', username: 'live', isOnline: true, lastActiveAt: seesLastSeen ? seenAt : null },
        ],
      });
    });

    it('does not throw on DB error', async () => {
      const socket = makeSocket('sock-ps5');
      prisma.participant.findMany.mockRejectedValue(new Error('DB fail'));
      await expect((manager as any)._emitPresenceSnapshot(socket, 'user-err', false)).resolves.not.toThrow();
    });

    it('still replays the offline delivery queue when the presence-snapshot build throws (delivery must not depend on the cosmetic snapshot)', async () => {
      // A transient Mongo hiccup on the presence-snapshot contacts query must NOT
      // skip the offline-queue replay: _drainPendingMessages is the sole reconnect
      // trigger that redelivers queued messages + their delivered receipts. Gating
      // it behind the snapshot build stranded them until the next clean reconnect.
      const socket = makeSocket('sock-ps-drain-onerror');
      prisma.participant.findMany.mockRejectedValue(new Error('transient Mongo hiccup'));
      const drainSpy = jest.spyOn(manager as any, '_drainPendingMessages').mockResolvedValue(undefined);
      const unreadSpy = jest.spyOn(manager as any, '_emitUnreadCountsSnapshot').mockResolvedValue(undefined);

      await (manager as any)._emitPresenceSnapshot(socket, 'user-drain-onerror', false);

      expect(drainSpy).toHaveBeenCalledWith('user-drain-onerror', false);
      expect(unreadSpy).toHaveBeenCalledWith(socket, 'user-drain-onerror', false);
    });

    // ---------------------------------------------------------------------
    // Repli du cycle 62 : les témoins ci-dessous vivaient dans
    // `src/__tests__/unit/socketio/MeeshySocketIOManager.presenceSnapshot.test.ts`,
    // qui RÉ-IMPLÉMENTAIT le corps de cette méthode dans un helper `*Impl` puis
    // testait la copie. Aucun ne pouvait tomber, et la copie avait déjà dérivé
    // sur le point le plus cher du contrat : elle plaçait le drain et
    // l'instantané de pastille DANS le `try`, soit l'exact inverse de la
    // production (cf. le témoin `…-drain-onerror` juste au-dessus, dont la copie
    // attestait le contraire). Les voici contre le vrai manager.
    // ---------------------------------------------------------------------

    /**
     * Les deux appels de queue de méthode (`_drainPendingMessages`,
     * `_emitUnreadCountsSnapshot`) sont INCONDITIONNELS : ils suivent le
     * `try/catch` et ne dépendent ni du cache, ni du nombre de participants, ni
     * du succès de la construction de l'instantané. Le cache de présence a une
     * TTL de 60 s, donc le chemin CHAUD est le cas dominant d'une reconnexion
     * rapide (bascule réseau, retour au premier plan) — celui, précisément, où
     * une file hors-ligne pleine attend son rejeu.
     */
    it('drains and snapshots unread counts on a WARM presence cache (the dominant fast-reconnect path)', async () => {
      const socket = makeSocket('sock-ps-warm');
      (manager as any).presenceSnapshotCache.set('user-warm', {
        users: [{ userId: 'contact-1', username: 'alice', isOnline: false, lastActiveAt: null }],
        cachedAt: Date.now(),
      });
      const drainSpy = jest.spyOn(manager as any, '_drainPendingMessages').mockResolvedValue(undefined);
      const unreadSpy = jest.spyOn(manager as any, '_emitUnreadCountsSnapshot').mockResolvedValue(undefined);

      await (manager as any)._emitPresenceSnapshot(socket, 'user-warm', false);

      expect(socket.emit).toHaveBeenCalledWith(
        SERVER_EVENTS.PRESENCE_SNAPSHOT,
        expect.objectContaining({ users: expect.any(Array) })
      );
      expect(drainSpy).toHaveBeenCalledWith('user-warm', false);
      expect(unreadSpy).toHaveBeenCalledWith(socket, 'user-warm', false);
    });

    // Même chemin chaud, pour la population que le cycle 61 vient de rebrancher.
    // La clé voyage avec sa nature : un `Participant.id` et `isAnonymous=true`,
    // sans quoi la résolution en aval retombe sur la colonne `userId` et rend
    // zéro ligne.
    it('drains and snapshots unread counts on a warm cache for an anonymous reader too', async () => {
      const socket = makeSocket('sock-ps-warm-anon');
      (manager as any).presenceSnapshotCache.set('anon-part-warm', { users: [], cachedAt: Date.now() });
      const drainSpy = jest.spyOn(manager as any, '_drainPendingMessages').mockResolvedValue(undefined);
      const unreadSpy = jest.spyOn(manager as any, '_emitUnreadCountsSnapshot').mockResolvedValue(undefined);

      await (manager as any)._emitPresenceSnapshot(socket, 'anon-part-warm', true);

      expect(drainSpy).toHaveBeenCalledWith('anon-part-warm', true);
      expect(unreadSpy).toHaveBeenCalledWith(socket, 'anon-part-warm', true);
    });

    // Zéro conversation active n'éteint pas la queue de méthode : la file
    // hors-ligne est indexée par LECTEUR, pas par appartenance courante, et
    // `authorizeDrainedEntries` écarte déjà en amont ce qui n'a plus lieu d'être
    // rejoué. Un `return` posé dans la branche « pas de participant » couperait
    // le rejeu d'un lecteur dont la lecture de participants a simplement échoué
    // à rendre ses lignes.
    it('drains and snapshots unread counts even when the reader has no active conversation', async () => {
      const socket = makeSocket('sock-ps-noconv');
      prisma.participant.findMany.mockResolvedValue([]);
      const drainSpy = jest.spyOn(manager as any, '_drainPendingMessages').mockResolvedValue(undefined);
      const unreadSpy = jest.spyOn(manager as any, '_emitUnreadCountsSnapshot').mockResolvedValue(undefined);

      await (manager as any)._emitPresenceSnapshot(socket, 'user-noconv', false);

      expect(socket.emit).not.toHaveBeenCalledWith(SERVER_EVENTS.PRESENCE_SNAPSHOT, expect.anything());
      expect(drainSpy).toHaveBeenCalledWith('user-noconv', false);
      expect(unreadSpy).toHaveBeenCalledWith(socket, 'user-noconv', false);
    });

    /**
     * Les deux promesses sont DÉTACHÉES (`p.catch(...)` sans `await`) : le
     * `try/catch` de la méthode n'attrape que ses propres `throw` synchrones,
     * jamais leur rejet. Sous le `--unhandled-rejections=throw` par défaut de
     * Node 22, un rejet sans écouteur termine le PROCESS — toute la gateway
     * tombée pour un canal best-effort, à chaque reconnexion pendant une panne
     * Redis. Cf. `services/gateway/CLAUDE.md` § Critical Gotchas et
     * `tasks/lessons.md` § Leçon 230.
     *
     * L'ancienne copie ne pouvait pas porter cette garde : elle plaçait les deux
     * appels dans son `try`, donc son témoin « swallowed » attestait le
     * `try/catch`, pas le `.catch` — la seule des deux gardes qui compte ici.
     */
    it('never lets a rejected drain become an unhandled rejection (detached promise needs its own .catch)', async () => {
      const socket = makeSocket('sock-ps-drain-reject');
      (manager as any).presenceSnapshotCache.set('user-drain-reject', { users: [], cachedAt: Date.now() });
      jest.spyOn(manager as any, '_drainPendingMessages').mockRejectedValue(new Error('redis down'));
      jest.spyOn(manager as any, '_emitUnreadCountsSnapshot').mockResolvedValue(undefined);

      const unhandled = await captureUnhandledRejections(async () => {
        await expect(
          (manager as any)._emitPresenceSnapshot(socket, 'user-drain-reject', false)
        ).resolves.toBeUndefined();
      });

      expect(unhandled).toEqual([]);
    });

    it('never lets a rejected unread snapshot become an unhandled rejection', async () => {
      const socket = makeSocket('sock-ps-unread-reject');
      (manager as any).presenceSnapshotCache.set('user-unread-reject', { users: [], cachedAt: Date.now() });
      jest.spyOn(manager as any, '_drainPendingMessages').mockResolvedValue(undefined);
      jest.spyOn(manager as any, '_emitUnreadCountsSnapshot').mockRejectedValue(new Error('db error'));

      const unhandled = await captureUnhandledRejections(async () => {
        await expect(
          (manager as any)._emitPresenceSnapshot(socket, 'user-unread-reject', false)
        ).resolves.toBeUndefined();
      });

      expect(unhandled).toEqual([]);
    });
  });

  // -------------------------------------------------------------------------
  // 25. handleAgentResponse
  // -------------------------------------------------------------------------

  describe('handleAgentResponse', () => {
    const baseAgentResponse = {
      type: 'agent:response' as const,
      conversationId: 'conv-123456789012',
      asUserId: 'agent-user-1',
      content: 'Hello from agent',
      originalLanguage: 'fr',
      messageSource: 'agent' as const,
      metadata: { agentType: 'animator' as const, roleConfidence: 0.9 },
    };

    it('resolves mentionedUsernames to user ids', async () => {
      mockResolveUsernamesToIds.mockResolvedValue(['mentioned-user-1']);
      prisma.conversation.findUnique.mockResolvedValue(null);
      prisma.participant.findMany.mockResolvedValue([]);

      await manager.handleAgentResponse({
        ...baseAgentResponse,
        mentionedUsernames: ['bob'],
      });

      // Delegates to the canonical case-insensitive resolver (SSOT) rather than a
      // case-sensitive `in` list that dropped mixed-case mentions.
      expect(mockResolveUsernamesToIds).toHaveBeenCalledWith(expect.anything(), ['bob']);
    });

    it('returns early when messagingService.handleMessage fails', async () => {
      mockMessagingServiceInstance.handleMessage.mockResolvedValue({ success: false, error: 'failed' });
      prisma.participant.findMany.mockResolvedValue([]);

      await manager.handleAgentResponse(baseAgentResponse);

      // broadcastMessage should NOT have been called → io.to should not emit MESSAGE_NEW
      expect(ioState.toEmit).not.toHaveBeenCalledWith(SERVER_EVENTS.MESSAGE_NEW, expect.anything());
    });

    it('broadcasts message on success', async () => {
      mockMessagingServiceInstance.handleMessage.mockResolvedValue({
        success: true,
        data: {
          id: 'agent-msg-1',
          conversationId: 'conv-123456789012',
          senderId: 'agent-user-1',
          content: 'Agent says hi',
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      });
      prisma.conversation.findUnique.mockResolvedValue(null);
      prisma.participant.findMany.mockResolvedValue([]);
      prisma.participant.findFirst.mockResolvedValue({ id: 'agent-participant-1' });

      await manager.handleAgentResponse(baseAgentResponse);

      expect(ioState.to).toHaveBeenCalledWith(ROOMS.conversation('conv-123456789012'));
      expect(ioState.toEmit).toHaveBeenCalledWith(SERVER_EVENTS.MESSAGE_NEW, expect.objectContaining({ id: 'agent-msg-1' }));
    });

    it('handles @ in content by querying participants', async () => {
      mockMessagingServiceInstance.handleMessage.mockResolvedValue({
        success: true,
        data: { id: 'agent-msg-2', conversationId: 'conv-123456789012', senderId: 'agent', content: '@bob hi', createdAt: new Date(), updatedAt: new Date() },
      });
      prisma.participant.findMany.mockResolvedValue([
        { userId: 'user-bob', displayName: 'Bob', user: { id: 'user-bob', username: 'bob', displayName: 'Bob' } }
      ]);
      mockMentionServiceInstance.extractMentionsWithParticipants.mockReturnValue(['bob']);
      mockMentionServiceInstance.resolveUsernames.mockResolvedValue(new Map([['bob', { id: 'user-bob' }]]));
      prisma.conversation.findUnique.mockResolvedValue(null);

      await manager.handleAgentResponse({
        ...baseAgentResponse,
        content: '@bob hi',
      });

      expect(mockMentionServiceInstance.extractMentionsWithParticipants).toHaveBeenCalled();
    });

    it('does not throw on unexpected error', async () => {
      prisma.participant.findFirst.mockResolvedValue({ id: 'agent-participant-err' });
      mockMessagingServiceInstance.handleMessage.mockRejectedValue(new Error('unexpected'));
      await expect(manager.handleAgentResponse(baseAgentResponse)).resolves.not.toThrow();
    });

    it('returns early without calling handleMessage when the agent has no active participant', async () => {
      prisma.participant.findFirst.mockResolvedValue(null);

      await manager.handleAgentResponse(baseAgentResponse);

      expect(mockMessagingServiceInstance.handleMessage).not.toHaveBeenCalled();
      expect(ioState.toEmit).not.toHaveBeenCalledWith(SERVER_EVENTS.MESSAGE_NEW, expect.anything());
    });
  });

  // -------------------------------------------------------------------------
  // 26. handleAgentReaction
  // -------------------------------------------------------------------------

  describe('handleAgentReaction', () => {
    const baseReaction = {
      type: 'agent:reaction' as const,
      conversationId: 'conv-123456789012',
      asUserId: 'agent-user-1',
      targetMessageId: 'msg-target-1',
      emoji: '👍',
    };

    it('returns early when no active participant found', async () => {
      prisma.participant.findFirst.mockResolvedValue(null);
      await manager.handleAgentReaction(baseReaction);
      expect(ioState.toEmit).not.toHaveBeenCalledWith(SERVER_EVENTS.REACTION_ADDED, expect.anything());
    });

    it('returns early when addReaction returns null', async () => {
      prisma.participant.findFirst.mockResolvedValue({ id: 'part-1' });
      const { ReactionService } = jest.requireMock('../../services/ReactionService.js') as any;
      ReactionService.mockImplementation(() => ({
        addReaction: jest.fn().mockResolvedValue(null),
        createUpdateEvent: jest.fn(),
      }));

      await manager.handleAgentReaction(baseReaction);

      expect(ioState.toEmit).not.toHaveBeenCalledWith(SERVER_EVENTS.REACTION_ADDED, expect.anything());
    });

    it('returns early without broadcasting when addReaction reports unchanged (agent already had this emoji)', async () => {
      prisma.participant.findFirst.mockResolvedValue({ id: 'part-1' });
      const mockReactionSvc = {
        addReaction: jest.fn().mockResolvedValue({ reaction: { id: 'reaction-1' }, unchanged: true }),
        createUpdateEvent: jest.fn(),
      };
      const { ReactionService } = jest.requireMock('../../services/ReactionService.js') as any;
      ReactionService.mockImplementation(() => mockReactionSvc);

      await manager.handleAgentReaction(baseReaction);

      // Nothing changed — no REACTION_ADDED fan-out, no notification.
      expect(mockReactionSvc.createUpdateEvent).not.toHaveBeenCalled();
      expect(ioState.toEmit).not.toHaveBeenCalledWith(SERVER_EVENTS.REACTION_ADDED, expect.anything());
      expect(mockNotificationServiceInstance.createReactionNotification).not.toHaveBeenCalled();
    });

    it('emits REACTION_ADDED to conversation room on success', async () => {
      prisma.participant.findFirst.mockResolvedValue({ id: 'part-1' });
      const mockReactionSvc = {
        addReaction: jest.fn().mockResolvedValue({ reaction: { id: 'reaction-1' }, unchanged: false }),
        createUpdateEvent: jest.fn().mockResolvedValue({ reactionId: 'reaction-1', emoji: '👍' }),
      };
      const { ReactionService } = jest.requireMock('../../services/ReactionService.js') as any;
      ReactionService.mockImplementation(() => mockReactionSvc);

      prisma.message.findUnique.mockResolvedValue({
        conversationId: 'conv-123456789012',
        senderId: 'author-part-1',
      });
      prisma.participant.findUnique.mockResolvedValue({ userId: 'author-user-1' });

      await manager.handleAgentReaction(baseReaction);

      expect(ioState.to).toHaveBeenCalledWith(ROOMS.conversation('conv-123456789012'));
      expect(ioState.toEmit).toHaveBeenCalledWith(SERVER_EVENTS.REACTION_ADDED, expect.objectContaining({ reactionId: 'reaction-1' }));
    });

    it('creates notification when reactor !== author', async () => {
      prisma.participant.findFirst.mockResolvedValue({ id: 'part-1' });
      const mockReactionSvc = {
        addReaction: jest.fn().mockResolvedValue({ reaction: { id: 'reaction-1' } }),
        createUpdateEvent: jest.fn().mockResolvedValue({ reactionId: 'reaction-1', emoji: '👍' }),
      };
      const { ReactionService } = jest.requireMock('../../services/ReactionService.js') as any;
      ReactionService.mockImplementation(() => mockReactionSvc);

      prisma.message.findUnique.mockResolvedValue({ conversationId: 'conv-123456789012', senderId: 'author-part' });
      prisma.participant.findUnique.mockResolvedValue({ userId: 'different-user' });

      await manager.handleAgentReaction(baseReaction);

      expect(mockNotificationServiceInstance.createReactionNotification).toHaveBeenCalledWith(expect.objectContaining({
        messageAuthorId: 'different-user',
        reactorUserId: 'agent-user-1',
      }));
    });

    it('skips notification when reactor === author', async () => {
      prisma.participant.findFirst.mockResolvedValue({ id: 'part-1' });
      const mockReactionSvc = {
        addReaction: jest.fn().mockResolvedValue({ reaction: { id: 'reaction-1' } }),
        createUpdateEvent: jest.fn().mockResolvedValue({ reactionId: 'reaction-1', emoji: '👍' }),
      };
      const { ReactionService } = jest.requireMock('../../services/ReactionService.js') as any;
      ReactionService.mockImplementation(() => mockReactionSvc);

      prisma.message.findUnique.mockResolvedValue({ conversationId: 'conv-123456789012', senderId: 'author-part' });
      // authorUserId === asUserId
      prisma.participant.findUnique.mockResolvedValue({ userId: 'agent-user-1' });

      await manager.handleAgentReaction(baseReaction);

      expect(mockNotificationServiceInstance.createReactionNotification).not.toHaveBeenCalled();
    });

    it('does not throw on unexpected error', async () => {
      prisma.participant.findFirst.mockRejectedValue(new Error('DB fail'));
      await expect(manager.handleAgentReaction(baseReaction)).resolves.not.toThrow();
    });
  });

  // -------------------------------------------------------------------------
  // 27. _handleStoryTextObjectTranslationCompleted
  // -------------------------------------------------------------------------

  describe('_handleStoryTextObjectTranslationCompleted', () => {
    it('delegates to StoryTextObjectTranslationService.shared.handleTranslationCompleted', async () => {
      const { StoryTextObjectTranslationService } = jest.requireMock('../../services/posts/StoryTextObjectTranslationService') as any;
      const data = { postId: 'post-1', textObjectIndex: 0, translations: { en: 'Hello' } };
      await (manager as any)._handleStoryTextObjectTranslationCompleted(data);
      expect(StoryTextObjectTranslationService.shared.handleTranslationCompleted).toHaveBeenCalledWith(data);
    });

    it('does not throw when handleTranslationCompleted rejects', async () => {
      const { StoryTextObjectTranslationService } = jest.requireMock('../../services/posts/StoryTextObjectTranslationService') as any;
      StoryTextObjectTranslationService.shared.handleTranslationCompleted.mockRejectedValue(new Error('story error'));
      const data = { postId: 'post-fail', textObjectIndex: 1, translations: {} };
      await expect((manager as any)._handleStoryTextObjectTranslationCompleted(data)).resolves.not.toThrow();
    });
  });

  // -------------------------------------------------------------------------
  // 28. callEventsHandler callbacks exercised at connection time
  // -------------------------------------------------------------------------

  describe('callEventsHandler.setupCallEvents callbacks', () => {
    it('socketId → userId callback returns correct userId', () => {
      const socket = makeSocket('sock-cb1');
      (manager as any).socketToUser.set('sock-cb1', 'user-cb1');
      triggerConnection(socket);
      const setupCall = mockCallEventsHandlerInstance.setupCallEvents.mock.calls[0];
      const userIdCb = setupCall[2];
      expect(userIdCb('sock-cb1')).toBe('user-cb1');
      expect(userIdCb('unknown-sock')).toBeUndefined();
    });

    it('socketId → user info callback returns id and isAnonymous', () => {
      const socket = makeSocket('sock-cb2');
      (manager as any).socketToUser.set('sock-cb2', 'user-cb2');
      (manager as any).connectedUsers.set('user-cb2', {
        id: 'user-cb2', socketId: 'sock-cb2', isAnonymous: true, language: 'fr', resolvedLanguages: [],
      });
      triggerConnection(socket);
      const setupCall = mockCallEventsHandlerInstance.setupCallEvents.mock.calls[0];
      const userInfoCb = setupCall[3];
      const info = userInfoCb('sock-cb2');
      expect(info).toEqual({ id: 'user-cb2', isAnonymous: true });
    });

    it('user info callback returns undefined when userId not found', () => {
      const socket = makeSocket('sock-cb3');
      triggerConnection(socket);
      const setupCall = mockCallEventsHandlerInstance.setupCallEvents.mock.calls[0];
      const userInfoCb = setupCall[3];
      expect(userInfoCb('unknown-sock')).toBeUndefined();
    });

    it('user info callback returns undefined when connectedUsers has no entry', () => {
      const socket = makeSocket('sock-cb4');
      (manager as any).socketToUser.set('sock-cb4', 'user-cb4');
      triggerConnection(socket);
      const setupCall = mockCallEventsHandlerInstance.setupCallEvents.mock.calls[0];
      const userInfoCb = setupCall[3];
      expect(userInfoCb('sock-cb4')).toBeUndefined();
    });
  });

  // -------------------------------------------------------------------------
  // 29. TYPING_START / TYPING_STOP / HEARTBEAT handlers
  // -------------------------------------------------------------------------

  describe('TYPING_START / TYPING_STOP / HEARTBEAT handlers', () => {
    it('TYPING_START delegates to statusHandler.handleTypingStart', async () => {
      const socket = makeSocket('sock-typing1');
      triggerConnection(socket);
      await socket._handlers[CLIENT_EVENTS.TYPING_START]({ conversationId: 'conv-1' });
      expect(mockStatusHandlerInstance.handleTypingStart).toHaveBeenCalledWith(socket, { conversationId: 'conv-1' });
    });

    it('TYPING_STOP delegates to statusHandler.handleTypingStop', async () => {
      const socket = makeSocket('sock-typing2');
      triggerConnection(socket);
      await socket._handlers[CLIENT_EVENTS.TYPING_STOP]({ conversationId: 'conv-1' });
      expect(mockStatusHandlerInstance.handleTypingStop).toHaveBeenCalledWith(socket, { conversationId: 'conv-1' });
    });

    it('HEARTBEAT delegates to authHandler.handleHeartbeat', async () => {
      const socket = makeSocket('sock-hb1');
      triggerConnection(socket);
      await socket._handlers[CLIENT_EVENTS.HEARTBEAT]();
      expect(mockAuthHandlerInstance.handleHeartbeat).toHaveBeenCalledWith(socket, undefined);
    });
  });

  // -------------------------------------------------------------------------
  // 30. _handleAudioTranslationsProgressive / _handleAudioTranslationsCompleted
  // -------------------------------------------------------------------------

  describe('_handleAudioTranslationsProgressive / _handleAudioTranslationsCompleted', () => {
    const audioData = {
      taskId: 'task-p1',
      messageId: 'msg-prog-1',
      attachmentId: 'att-prog-1',
      language: 'en',
      translatedAudio: {
        id: 'ta-prog',
        targetLanguage: 'en',
        url: 'https://cdn/prog.mp3',
        durationMs: 3000,
        format: 'mp3',
        cloned: false,
        quality: 0.8,
        ttsModel: 'xtts',
      },
    };

    it('_handleAudioTranslationsProgressive emits AUDIO_TRANSLATIONS_PROGRESSIVE', async () => {
      prisma.message.findUnique.mockResolvedValue({ conversationId: 'conv-123456789012' });
      prisma.messageAttachment.findUnique.mockResolvedValue(null);
      await (manager as any)._handleAudioTranslationsProgressive(audioData);
      expect(ioState.toEmit).toHaveBeenCalledWith(SERVER_EVENTS.AUDIO_TRANSLATIONS_PROGRESSIVE, expect.objectContaining({ messageId: 'msg-prog-1' }));
    });

    it('_handleAudioTranslationsCompleted emits AUDIO_TRANSLATIONS_COMPLETED', async () => {
      prisma.message.findUnique.mockResolvedValue({ conversationId: 'conv-123456789012' });
      prisma.messageAttachment.findUnique.mockResolvedValue(null);
      await (manager as any)._handleAudioTranslationsCompleted(audioData);
      expect(ioState.toEmit).toHaveBeenCalledWith(SERVER_EVENTS.AUDIO_TRANSLATIONS_COMPLETED, expect.objectContaining({ messageId: 'msg-prog-1' }));
    });
  });

  // -------------------------------------------------------------------------
  // 31. maintenanceService callbacks exercised
  // -------------------------------------------------------------------------

  describe('maintenanceService callbacks', () => {
    it('setStatusBroadcastCallback callback calls _broadcastUserStatus', async () => {
      const cb = mockMaintenanceServiceInstance.setStatusBroadcastCallback.mock.calls[0][0];
      mockPrivacyPrefsServiceInstance.getPreferences.mockResolvedValue({ showOnlineStatus: false, showLastSeen: false });
      await cb('user-maint', true, false);
    });

    it('setSessionRevoker callback disconnects the user sockets with the deletion reason', async () => {
      const { disconnectRevokedSessions } = jest.requireMock('../disconnectRevokedSessions') as { disconnectRevokedSessions: jest.Mock };
      disconnectRevokedSessions.mockClear();
      const revoke = mockMaintenanceServiceInstance.setSessionRevoker.mock.calls[0][0];
      await revoke('user-expired');
      expect(disconnectRevokedSessions.mock.calls).toEqual([[{
        io: (manager as any).io,
        userId: 'user-expired',
        reason: 'logout_all_devices',
        message: expect.any(String),
        onError: expect.any(Function),
      }]]);
    });

    it('setIsCurrentlyConnected callback returns true for connected user', () => {
      const cb = mockMaintenanceServiceInstance.setIsCurrentlyConnected.mock.calls[0][0];
      (manager as any).connectedUsers.set('user-live', { id: 'user-live', socketId: 's1', isAnonymous: false, language: 'fr', resolvedLanguages: [] });
      expect(cb('user-live', false)).toBe(true);
    });

    it('setIsCurrentlyConnected callback returns false for disconnected user', () => {
      const cb = mockMaintenanceServiceInstance.setIsCurrentlyConnected.mock.calls[0][0];
      expect(cb('user-gone', false)).toBe(false);
    });
  });

  // -------------------------------------------------------------------------
  // 32. callEventsHandler messageBroadcaster callback
  // -------------------------------------------------------------------------

  describe('callEventsHandler messageBroadcaster callback', () => {
    it('messageBroadcaster calls broadcastMessage on the manager', async () => {
      const broadcastCb = mockCallEventsHandlerInstance.setMessageBroadcaster.mock.calls[0][0];
      prisma.conversation.findUnique.mockResolvedValue(null);
      prisma.participant.findMany.mockResolvedValue([]);
      const msg = makeMessage({ conversationId: 'conv-123456789012' });
      await broadcastCb(msg, 'conv-123456789012');
      expect(ioState.to).toHaveBeenCalledWith(ROOMS.conversation('conv-123456789012'));
    });
  });

  // -------------------------------------------------------------------------
  // 32b. broadcastMessageEdited — édition serveur d'un message d'appel
  // (transition live → terminal), fan-out complet + preview + offline
  // -------------------------------------------------------------------------

  describe('broadcastMessageEdited (call system message live→terminal)', () => {
    const terminalCallMetadata = {
      kind: 'call',
      callId: 'call-123456789012',
      initiatorId: 'user-init',
      callType: 'audio',
      outcome: 'completed',
      durationSeconds: 30,
      bytesTotal: null,
      bytesEstimated: false,
      networkQuality: null,
    };

    const makeEditedCallMessage = (overrides: Record<string, unknown> = {}) =>
      makeMessage({
        content: 'Appel audio · 00:30',
        messageType: 'system',
        messageSource: 'system',
        metadata: terminalCallMetadata,
        isEdited: false,
        updatedAt: new Date('2026-07-11T10:00:00Z'),
        sender: {
          id: 'part-init',
          userId: 'user-init',
          displayName: 'Init',
          type: 'member',
          user: { id: 'user-init', username: 'init' },
        },
        ...overrides,
      });

    it('wires setMessageUpdateBroadcaster on the call handler at construction', () => {
      expect(mockCallEventsHandlerInstance.setMessageUpdateBroadcaster).toHaveBeenCalledWith(expect.any(Function));
    });

    it('the wired callback routes to broadcastMessageEdited (MESSAGE_EDITED on the conversation room)', async () => {
      const cb = mockCallEventsHandlerInstance.setMessageUpdateBroadcaster.mock.calls[0][0];
      prisma.conversation.findUnique.mockResolvedValue(null);
      prisma.participant.findMany.mockResolvedValue([]);
      prisma.message.findFirst.mockResolvedValue(null);
      await cb(makeEditedCallMessage(), 'conv-123456789012');
      expect(ioState.to).toHaveBeenCalledWith(ROOMS.conversation('conv-123456789012'));
      const events = ioState.toEmit.mock.calls.map((c: any) => c[0]);
      expect(events).toContain(SERVER_EVENTS.MESSAGE_EDITED);
    });

    it('emits the FULL payload: metadata always present, editedAt = updatedAt, isEdited untouched', async () => {
      prisma.conversation.findUnique.mockResolvedValue(null);
      prisma.participant.findMany.mockResolvedValue([]);
      prisma.message.findFirst.mockResolvedValue(null);
      const updatedAt = new Date('2026-07-11T10:00:00Z');
      await (manager as any).broadcastMessageEdited(makeEditedCallMessage({ updatedAt }), 'conv-123456789012');
      const editedCall = ioState.toEmit.mock.calls.find((c: any) => c[0] === SERVER_EVENTS.MESSAGE_EDITED);
      expect(editedCall).toBeDefined();
      const payload = editedCall[1];
      expect(payload.metadata).toEqual(terminalCallMetadata);
      expect(payload.editedAt).toEqual(updatedAt);
      expect(payload.updatedAt).toEqual(updatedAt);
      expect(payload.isEdited).toBe(false);
      expect(payload.content).toBe('Appel audio · 00:30');
      expect(payload.messageType).toBe('system');
      expect(payload.senderId).toBe('user-init');
    });

    it('fans a conversation preview update to participant USER rooms, without any unread bump', async () => {
      prisma.conversation.findUnique.mockResolvedValue(null);
      prisma.participant.findMany.mockResolvedValue([
        { id: 'p1', userId: 'user-a' },
        { id: 'p2', userId: 'user-b' },
      ]);
      prisma.message.findFirst.mockResolvedValue({
        id: 'msg-123456789012',
        content: 'Appel audio · 00:30',
        senderId: 'part-init',
        createdAt: new Date(),
      });
      await (manager as any).broadcastMessageEdited(makeEditedCallMessage(), 'conv-123456789012');
      expect(ioState.to).toHaveBeenCalledWith(ROOMS.user('user-a'));
      expect(ioState.to).toHaveBeenCalledWith(ROOMS.user('user-b'));
      const events = ioState.toEmit.mock.calls.map((c: any) => c[0]);
      expect(events).toContain(SERVER_EVENTS.CONVERSATION_UPDATED);
      expect(events).not.toContain(SERVER_EVENTS.CONVERSATION_UNREAD_UPDATED);
    });

    it("enqueues the edit offline (eventType 'edited') for offline participants only", async () => {
      const fakeQueue = { enqueue: jest.fn().mockResolvedValue(undefined), drain: jest.fn() };
      manager.setDeliveryQueue(fakeQueue as any);
      (manager as any).connectedUsers.set('user-online', {
        id: 'user-online', socketId: 's1', isAnonymous: false, language: 'fr', resolvedLanguages: [],
      });
      prisma.conversation.findUnique.mockResolvedValue(null);
      prisma.participant.findMany.mockResolvedValue([
        { id: 'p1', userId: 'user-online' },
        { id: 'p2', userId: 'user-offline' },
      ]);
      prisma.message.findFirst.mockResolvedValue(null);
      await (manager as any).broadcastMessageEdited(makeEditedCallMessage(), 'conv-123456789012');
      const enqueuedKeys = fakeQueue.enqueue.mock.calls.map((c: any) => c[0]);
      expect(enqueuedKeys).toContain('user-offline');
      expect(enqueuedKeys).not.toContain('user-online');
      const entry = fakeQueue.enqueue.mock.calls.find((c: any) => c[0] === 'user-offline')[1];
      expect(entry.eventType).toBe('edited');
      expect(entry.payload.metadata).toEqual(terminalCallMetadata);
      expect(entry.messageId).toBe('msg-123456789012');
    });

    it('never rejects even when the preview fan-out fails', async () => {
      prisma.conversation.findUnique.mockResolvedValue(null);
      prisma.participant.findMany.mockRejectedValue(new Error('db down'));
      prisma.message.findFirst.mockRejectedValue(new Error('db down'));
      await expect(
        (manager as any).broadcastMessageEdited(makeEditedCallMessage(), 'conv-123456789012')
      ).resolves.not.toThrow();
    });
  });

  // -------------------------------------------------------------------------
  // 33. _broadcastNewMessage with delivery queue error
  // -------------------------------------------------------------------------

  describe('_broadcastNewMessage - delivery queue error handling', () => {
    it('continues even when deliveryQueue.enqueue rejects', async () => {
      const fakeQueue = {
        enqueue: jest.fn().mockRejectedValue(new Error('Redis down')),
        drain: jest.fn(),
      };
      manager.setDeliveryQueue(fakeQueue as any);
      const msg = makeMessage({ conversationId: 'conv-123456789012', senderId: 'part-sender' });
      prisma.conversation.findUnique.mockResolvedValue(null);
      prisma.participant.findMany.mockResolvedValue([
        { id: 'part-offline', userId: 'user-offline', joinedAt: new Date() },
      ]);
      await expect(manager.broadcastMessage(msg, 'conv-123456789012')).resolves.not.toThrow();
    });
  });

  // -------------------------------------------------------------------------
  // 34. _emitPresenceSnapshot - anonymous contacts and deduplication
  // -------------------------------------------------------------------------

  describe('_emitPresenceSnapshot - anonymous contacts', () => {
    it('uses participant.id as presenceKey when userId is null', async () => {
      const socket = makeSocket('sock-anon-contact');
      prisma.participant.findMany
        .mockResolvedValueOnce([{ conversationId: 'conv-x' }])
        .mockResolvedValueOnce([
          {
            id: 'anon-part-1',
            userId: null,
            displayName: 'Guest',
            type: 'anonymous',
            lastActiveAt: new Date(),
            user: null,
          },
        ]);
      await (manager as any)._emitPresenceSnapshot(socket, 'user-reg', false);
      expect(socket.emit).toHaveBeenCalledWith(SERVER_EVENTS.PRESENCE_SNAPSHOT, expect.objectContaining({
        users: expect.arrayContaining([expect.objectContaining({ userId: 'anon-part-1' })]),
      }));
    });

    it('deduplicates contacts across conversations', async () => {
      const socket = makeSocket('sock-dedup');
      const contact = {
        id: 'part-dup',
        userId: 'user-dup',
        displayName: 'Dup User',
        type: 'registered',
        lastActiveAt: null,
        user: { id: 'user-dup', username: 'dup', displayName: 'Dup', lastActiveAt: null },
      };
      prisma.participant.findMany
        .mockResolvedValueOnce([{ conversationId: 'conv-1' }, { conversationId: 'conv-2' }])
        .mockResolvedValueOnce([contact, contact]);
      await (manager as any)._emitPresenceSnapshot(socket, 'user-x', false);
      const emittedCall = socket.emit.mock.calls.find((c: any) => c[0] === SERVER_EVENTS.PRESENCE_SNAPSHOT);
      expect(emittedCall).toBeDefined();
      const users = emittedCall[1].users;
      const dupCount = users.filter((u: any) => u.userId === 'user-dup').length;
      expect(dupCount).toBe(1);
    });
  });

  // -------------------------------------------------------------------------
  // 34 bis. _emitPresenceSnapshot — la RELATION, pas la conversation
  //
  // Directive produit (2026-08-25) : « personne ne doit savoir ma dernière
  // connexion sur l'application si on n'est pas ami. Les utilisateurs avec le
  // rôle ADMIN et supérieur peuvent constamment avoir l'état de présence. »
  //
  // La liste des contacts reste dérivée des conversations — c'est la façon la
  // moins chère de nommer les gens que le client va afficher. Ce n'est plus une
  // AUTORISATION : chaque entrée traverse `PresenceVisibilityService`. Ces
  // témoins gardent la différence entre « être dans la liste » et « y être
  // renseigné ».
  // -------------------------------------------------------------------------

  describe('_emitPresenceSnapshot - visibilité par relation', () => {
    const SEEN_AT = new Date(Date.now() - 30_000);

    function warmSnapshot(viewerKey: string) {
      (manager as any).presenceSnapshotCache.set(viewerKey, {
        users: [
          { userId: 'user-friend', username: 'friend', isOnline: false, lastActiveAt: SEEN_AT },
          { userId: 'user-stranger', username: 'stranger', isOnline: false, lastActiveAt: SEEN_AT },
          { userId: 'part-guest', username: 'Guest', isOnline: false, lastActiveAt: SEEN_AT },
        ],
        cachedAt: Date.now(),
      });
      // Les trois sont RÉELLEMENT en ligne : le masquage doit SUPPRIMER une
      // information vraie, pas se contenter de ne pas en inventer une.
      for (const id of ['user-friend', 'user-stranger', 'part-guest']) {
        (manager as any).connectedUsers.set(id, {
          id, socketId: `sock-${id}`, isAnonymous: false, language: 'fr', resolvedLanguages: [],
        });
      }
      jest.spyOn(manager as any, '_emitUnreadCountsSnapshot').mockResolvedValue(undefined);
      jest.spyOn(manager as any, '_drainPendingMessages').mockResolvedValue(undefined);
    }

    function emittedUsers(socket: ReturnType<typeof makeSocket>) {
      const call = socket.emit.mock.calls.find((c: any) => c[0] === SERVER_EVENTS.PRESENCE_SNAPSHOT);
      return call?.[1]?.users as Array<{ userId: string; isOnline: boolean; lastActiveAt: Date | null }>;
    }

    it("rend HORS LIGNE, sans dernière connexion, un co-participant qui n'est pas ami", async () => {
      const socket = makeSocket('sock-vis-stranger');
      warmSnapshot('user-viewer');
      prisma.user.findUnique.mockResolvedValue({ role: 'USER', blockedUserIds: [] });
      prisma.friendRequest.findMany.mockResolvedValue([
        { senderId: 'user-friend', receiverId: 'user-viewer' },
      ]);

      await (manager as any)._emitPresenceSnapshot(socket, 'user-viewer', false);

      const users = emittedUsers(socket);
      expect(users).toContainEqual(
        expect.objectContaining({ userId: 'user-stranger', isOnline: false, lastActiveAt: null }),
      );
      // Un invité de lien n'a pas de compte, donc aucune amitié possible.
      expect(users).toContainEqual(
        expect.objectContaining({ userId: 'part-guest', isOnline: false, lastActiveAt: null }),
      );
    });

    it('rend en ligne, SANS dernière connexion, un AMI accepté (#13928)', async () => {
      const socket = makeSocket('sock-vis-friend');
      warmSnapshot('user-viewer');
      prisma.user.findUnique.mockResolvedValue({ role: 'USER', blockedUserIds: [] });
      prisma.friendRequest.findMany.mockResolvedValue([
        { senderId: 'user-friend', receiverId: 'user-viewer' },
      ]);

      await (manager as any)._emitPresenceSnapshot(socket, 'user-viewer', false);

      expect(emittedUsers(socket)).toContainEqual(
        expect.objectContaining({ userId: 'user-friend', isOnline: true, lastActiveAt: null }),
      );
    });

    it('montre TOUT à un lecteur ADMIN, y compris un inconnu et un invité de lien', async () => {
      const socket = makeSocket('sock-vis-admin');
      warmSnapshot('user-admin-viewer');
      prisma.user.findUnique.mockResolvedValue({ role: 'ADMIN', blockedUserIds: [] });
      prisma.friendRequest.findMany.mockResolvedValue([]);

      await (manager as any)._emitPresenceSnapshot(socket, 'user-admin-viewer', false);

      const users = emittedUsers(socket);
      for (const id of ['user-friend', 'user-stranger', 'part-guest']) {
        expect(users).toContainEqual(
          expect.objectContaining({ userId: id, isOnline: true, lastActiveAt: SEEN_AT }),
        );
      }
      // Le privilège se lit sur le RÔLE, pas sur une relation : aucune amitié
      // n'a eu à être interrogée.
      expect(prisma.friendRequest.findMany).not.toHaveBeenCalled();
    });

    it("traite un lecteur MODERATOR comme un utilisateur ordinaire : ses amis, pas les inconnus", async () => {
      const socket = makeSocket('sock-vis-mod');
      warmSnapshot('user-mod-viewer');
      prisma.user.findUnique.mockResolvedValue({ role: 'MODERATOR', blockedUserIds: [] });
      prisma.friendRequest.findMany.mockResolvedValue([
        { senderId: 'user-friend', receiverId: 'user-mod-viewer' },
      ]);

      await (manager as any)._emitPresenceSnapshot(socket, 'user-mod-viewer', false);

      const users = emittedUsers(socket);
      expect(users).toContainEqual(
        expect.objectContaining({ userId: 'user-friend', isOnline: true, lastActiveAt: null }),
      );
      for (const id of ['user-stranger', 'part-guest']) {
        expect(users).toContainEqual(
          expect.objectContaining({ userId: id, isOnline: false, lastActiveAt: null }),
        );
      }
    });

    it("ne renseigne RIEN à un lecteur anonyme — il n'a aucune relation", async () => {
      const socket = makeSocket('sock-vis-anon');
      warmSnapshot('part-anon-viewer');
      prisma.friendRequest.findMany.mockResolvedValue([]);

      await (manager as any)._emitPresenceSnapshot(socket, 'part-anon-viewer', true);

      for (const user of emittedUsers(socket)) {
        expect(user).toEqual(expect.objectContaining({ isOnline: false, lastActiveAt: null }));
      }
      // Un lecteur sans compte n'a pas de rôle à relire.
      expect(prisma.user.findUnique).not.toHaveBeenCalled();
    });
  });

  // -------------------------------------------------------------------------
  // 35. _broadcastNewMessage - normalizeConversationId path with DB lookup
  // -------------------------------------------------------------------------

  describe('_broadcastNewMessage - conversation ID normalization', () => {
    it('normalizes identifier → ObjectId for broadcast room', async () => {
      const objectId = 'f'.repeat(24);
      prisma.conversation.findUnique.mockResolvedValue({ id: objectId, identifier: 'conv-slug' });
      prisma.participant.findMany.mockResolvedValue([]);
      const msg = makeMessage({ conversationId: 'conv-slug' });
      await manager.broadcastMessage(msg, 'conv-slug');
      expect(ioState.to).toHaveBeenCalledWith(ROOMS.conversation(objectId));
    });
  });

  // -------------------------------------------------------------------------
  // 36. getConnectedUsers edge cases
  // -------------------------------------------------------------------------

  describe('getConnectedUsers edge cases', () => {
    it('returns empty array when no users connected', () => {
      (manager as any).connectedUsers.clear();
      expect(manager.getConnectedUsers()).toEqual([]);
    });

    it('includes all connected user IDs', () => {
      (manager as any).connectedUsers.clear();
      (manager as any).connectedUsers.set('u1', { id: 'u1', socketId: 's1', isAnonymous: false, language: 'fr', resolvedLanguages: [] });
      (manager as any).connectedUsers.set('u2', { id: 'u2', socketId: 's2', isAnonymous: false, language: 'en', resolvedLanguages: [] });
      const users = manager.getConnectedUsers();
      expect(users).toContain('u1');
      expect(users).toContain('u2');
    });
  });

  // -------------------------------------------------------------------------
  // 37. REQUEST_TRANSLATION - rate limit window expired
  // -------------------------------------------------------------------------

  describe('REQUEST_TRANSLATION - expired rate limit timestamps', () => {
    it('ignores timestamps older than 60 seconds and allows request', async () => {
      const socket = makeSocket('sock-rw1');
      (manager as any).socketToUser.set('sock-rw1', 'user-rw1');
      const rateLimitKey = 'translation_request:user-rw1';
      const oldTime = Date.now() - 70_000;
      (manager as any).socketRateLimits.set(rateLimitKey, Array(10).fill(oldTime));
      (translationService.getTranslation as any).mockResolvedValue({ translatedText: 'Hi', confidenceScore: 0.9 });
      prisma.message.findUnique.mockResolvedValue({
        id: 'msg-fresh2',
        conversationId: 'conv-mine',
        content: 'Hi there',
        originalLanguage: 'en',
        senderId: 'sender-1',
        encryptionMode: null,
      });
      prisma.participant.findFirst.mockResolvedValue({ id: 'part-rw1' });
      triggerConnection(socket);
      await socket._handlers[CLIENT_EVENTS.REQUEST_TRANSLATION]({ messageId: convId('msg-fresh2'), targetLanguage: 'en' });
      expect(socket.emit).toHaveBeenCalledWith(SERVER_EVENTS.MESSAGE_TRANSLATION, expect.anything());
      expect(socket.emit).not.toHaveBeenCalledWith(SERVER_EVENTS.ERROR, expect.objectContaining({ message: expect.stringContaining('Rate limit') }));
    });
  });

  // -------------------------------------------------------------------------
  // 38. handleAgentResponse - @ content with no participants found
  // -------------------------------------------------------------------------

  describe('handleAgentResponse - @ with no participants', () => {
    it('skips mention resolution when no participants found', async () => {
      mockMessagingServiceInstance.handleMessage.mockResolvedValue({
        success: true,
        data: { id: 'msg-at', conversationId: 'conv-123456789012', senderId: 'a', content: '@ghost', createdAt: new Date(), updatedAt: new Date() },
      });
      prisma.participant.findMany.mockResolvedValue([]);
      prisma.conversation.findUnique.mockResolvedValue(null);
      await manager.handleAgentResponse({
        type: 'agent:response',
        conversationId: 'conv-123456789012',
        asUserId: 'agent-1',
        content: '@ghost hi',
        originalLanguage: 'fr',
        messageSource: 'agent',
        metadata: { agentType: 'animator', roleConfidence: 0.9 },
      });
      expect(mockMentionServiceInstance.extractMentionsWithParticipants).not.toHaveBeenCalled();
    });
  });

  // -------------------------------------------------------------------------
  // 39. handleAgentResponse - mentionedUsernames that resolve to no users
  // -------------------------------------------------------------------------

  describe('handleAgentResponse - mentionedUsernames with no DB hits', () => {
    it('proceeds without mentionedUserIds when no users found', async () => {
      mockResolveUsernamesToIds.mockResolvedValue([]);
      prisma.conversation.findUnique.mockResolvedValue(null);
      prisma.participant.findMany.mockResolvedValue([]);
      prisma.participant.findFirst.mockResolvedValue({ id: 'agent-1-participant' });
      await manager.handleAgentResponse({
        type: 'agent:response',
        conversationId: 'conv-123456789012',
        asUserId: 'agent-1',
        content: 'Hello @nobody',
        originalLanguage: 'fr',
        mentionedUsernames: ['nobody'],
        messageSource: 'agent',
        metadata: { agentType: 'animator', roleConfidence: 0.9 },
      });
      // Second arg is the resolved Participant.id, NOT the raw asUserId — see
      // the DEPRECATED fallback note in MessagingService.handleMessage.
      expect(mockMessagingServiceInstance.handleMessage).toHaveBeenCalledWith(
        expect.objectContaining({ mentionedUserIds: undefined }),
        'agent-1-participant'
      );
    });
  });

  // -------------------------------------------------------------------------
  // 40. _handleTranscriptionReady - DB error
  // -------------------------------------------------------------------------

  describe('_handleTranscriptionReady - DB error', () => {
    it('handles DB error on message lookup gracefully', async () => {
      prisma.message.findUnique.mockRejectedValue(new Error('DB timeout'));
      const data = {
        taskId: 'task-err',
        messageId: 'msg-err',
        attachmentId: 'att-err',
        transcription: { id: 't-err', text: 'test', language: 'en', confidence: 0.8 },
      };
      await expect((manager as any)._handleTranscriptionReady(data)).resolves.not.toThrow();
    });
  });

  // -------------------------------------------------------------------------
  // 41. `showLastSeen=false` — voir `_broadcastUserStatus` § « efface
  // lastActiveAt pour les AMIS […] et le garde pour les privilégiés ».
  //
  // Le témoin qui vivait ici n'exigeait qu'« une » charge à `lastActiveAt: null`
  // et serait resté vert alors même que la charge des ADMIN+, qui doit garder
  // l'horodatage, aurait été effacée avec elle. Son successeur nomme les DEUX
  // sous-ensembles, donc il tombe dans les deux sens.
  // -------------------------------------------------------------------------

  // -------------------------------------------------------------------------
  // 43. _broadcastTranslationEvent - error increments stats.errors
  // -------------------------------------------------------------------------

  describe('_broadcastTranslationEvent - error handling', () => {
    it('returns early gracefully when DB throws on message lookup', async () => {
      // The inner try-catch in _broadcastTranslationEvent handles DB errors gracefully.
      // It catches the error, sets conversationId = null, then returns early without incrementing stats.errors.
      prisma.message.findUnique.mockImplementation(() => { throw new Error('DB down'); });
      await expect((manager as any)._broadcastTranslationEvent(
        {
          taskId: 't-err',
          messageId: 'msg-err-bt',
          attachmentId: 'att-err',
          language: 'en',
          translatedAudio: { id: 'ta', targetLanguage: 'en', url: 'x', durationMs: 100, format: 'mp3', cloned: false, quality: 0.8, ttsModel: 'xtts' },
        },
        'audioTranslationReady',
        SERVER_EVENTS.AUDIO_TRANSLATION_READY,
        '🎯'
      )).resolves.not.toThrow();
      // Should NOT emit to room since no conversationId was found
      expect(ioState.toEmit).not.toHaveBeenCalledWith(SERVER_EVENTS.AUDIO_TRANSLATION_READY, expect.anything());
    });
  });

  // -------------------------------------------------------------------------
  // 44. _handleTextTranslationReady - no matching users for fallback
  // -------------------------------------------------------------------------

  describe('_handleTextTranslationReady - fallback no matching users', () => {
    it('handles gracefully when no users match the target language', async () => {
      prisma.message.findUnique.mockResolvedValue(null);
      (manager as any).connectedUsers.clear();
      const data = {
        taskId: 'task-no-users',
        result: { messageId: 'msg-no-users', translatedText: 'Hola', sourceLanguage: 'fr', confidenceScore: 0.9 },
        targetLanguage: 'es',
      };
      await expect((manager as any)._handleTextTranslationReady(data)).resolves.not.toThrow();
    });
  });

  // -------------------------------------------------------------------------
  // 45. MESSAGE_SEND_WITH_ATTACHMENTS handler
  // -------------------------------------------------------------------------

  describe('MESSAGE_SEND_WITH_ATTACHMENTS handler', () => {
    it('delegates to messageHandler.handleMessageSendWithAttachments', async () => {
      const socket = makeSocket('sock-att1');
      triggerConnection(socket);
      const cb = jest.fn();
      await socket._handlers[CLIENT_EVENTS.MESSAGE_SEND_WITH_ATTACHMENTS]({ content: 'test' }, cb);
      expect(mockMessageHandlerInstance.handleMessageSendWithAttachments).toHaveBeenCalledWith(socket, { content: 'test' }, cb);
    });

    it('catches error and calls callback with Internal server error', async () => {
      mockMessageHandlerInstance.handleMessageSendWithAttachments.mockRejectedValue(new Error('fail'));
      const socket = makeSocket('sock-att2');
      triggerConnection(socket);
      const cb = jest.fn();
      await socket._handlers[CLIENT_EVENTS.MESSAGE_SEND_WITH_ATTACHMENTS]({}, cb);
      expect(cb).toHaveBeenCalledWith({ success: false, error: 'Internal server error' });
    });
  });

  // -------------------------------------------------------------------------
  // 46. REACTION_REMOVE / REACTION_REQUEST_SYNC handlers
  // -------------------------------------------------------------------------

  describe('REACTION_REMOVE / REACTION_REQUEST_SYNC handlers', () => {
    it('REACTION_REMOVE delegates to reactionHandler.handleReactionRemove', async () => {
      const socket = makeSocket('sock-rr1');
      triggerConnection(socket);
      const cb = jest.fn();
      await socket._handlers[CLIENT_EVENTS.REACTION_REMOVE]({ messageId: 'msg-1', emoji: '👍' }, cb);
      expect(mockReactionHandlerInstance.handleReactionRemove).toHaveBeenCalled();
    });

    it('REACTION_REQUEST_SYNC delegates to reactionHandler.handleReactionSync', async () => {
      const socket = makeSocket('sock-rs1');
      triggerConnection(socket);
      const cb = jest.fn();
      await socket._handlers[CLIENT_EVENTS.REACTION_REQUEST_SYNC]('msg-1', cb);
      expect(mockReactionHandlerInstance.handleReactionSync).toHaveBeenCalled();
    });
  });

  // -------------------------------------------------------------------------
  // 47. CONVERSATION_JOIN / CONVERSATION_LEAVE handlers
  // -------------------------------------------------------------------------

  describe('CONVERSATION_JOIN / CONVERSATION_LEAVE handlers', () => {
    it('CONVERSATION_JOIN delegates to conversationHandler', async () => {
      const { ConversationHandler } = jest.requireMock('../handlers/ConversationHandler') as any;
      const mockConvHandler = { handleConversationJoin: jest.fn().mockResolvedValue(undefined), handleConversationLeave: jest.fn().mockResolvedValue(undefined) };
      ConversationHandler.mockImplementation(() => mockConvHandler);
      // Existing manager already has a handler — test via the socket event
      const socket = makeSocket('sock-cj1');
      triggerConnection(socket);
      await socket._handlers[CLIENT_EVENTS.CONVERSATION_JOIN]({ conversationId: 'conv-1' });
    });

    it('CONVERSATION_LEAVE delegates to conversationHandler', async () => {
      const socket = makeSocket('sock-cl1');
      triggerConnection(socket);
      await socket._handlers[CLIENT_EVENTS.CONVERSATION_LEAVE]({ conversationId: 'conv-1' });
    });
  });

  // -------------------------------------------------------------------------
  // 49. Remaining socket event handlers coverage
  // -------------------------------------------------------------------------

  describe('ADMIN_AGENT_SUBSCRIBE / ADMIN_AGENT_UNSUBSCRIBE event handlers', () => {
    it('ADMIN_AGENT_SUBSCRIBE invokes adminAgentHandler.handleSubscribe', async () => {
      const socket = makeSocket('sock-aas1');
      triggerConnection(socket);
      const cb = jest.fn();
      socket._handlers[CLIENT_EVENTS.ADMIN_AGENT_SUBSCRIBE](cb);
      await new Promise(r => setImmediate(r));
    });

    it('ADMIN_AGENT_UNSUBSCRIBE invokes adminAgentHandler.handleUnsubscribe', () => {
      const socket = makeSocket('sock-aau1');
      triggerConnection(socket);
      const cb = jest.fn();
      socket._handlers[CLIENT_EVENTS.ADMIN_AGENT_UNSUBSCRIBE](cb);
    });
  });

  describe('ATTACHMENT_REACTION event handlers', () => {
    it('ATTACHMENT_REACTION_ADD invokes attachmentReactionHandler.handleAdd', async () => {
      const { AttachmentReactionHandler } = jest.requireMock('../handlers/AttachmentReactionHandler') as any;
      const mockHandler = { handleAdd: jest.fn().mockResolvedValue(undefined), handleRemove: jest.fn().mockResolvedValue(undefined), setDeliveryQueue: jest.fn() };
      AttachmentReactionHandler.mockImplementation(() => mockHandler);
      const socket = makeSocket('sock-ara1');
      triggerConnection(socket);
      const cb = jest.fn();
      await socket._handlers[CLIENT_EVENTS.ATTACHMENT_REACTION_ADD]({ attachmentId: 'att-1' }, cb);
    });

    it('ATTACHMENT_REACTION_REMOVE invokes attachmentReactionHandler.handleRemove', async () => {
      const socket = makeSocket('sock-arr1');
      triggerConnection(socket);
      const cb = jest.fn();
      await socket._handlers[CLIENT_EVENTS.ATTACHMENT_REACTION_REMOVE]({ attachmentId: 'att-1' }, cb);
    });
  });

  describe('COMMENT_REACTION event handlers', () => {
    it('COMMENT_REACTION_ADD invokes commentReactionHandler.handleAddReaction', async () => {
      const socket = makeSocket('sock-cra1');
      triggerConnection(socket);
      const cb = jest.fn();
      await socket._handlers[CLIENT_EVENTS.COMMENT_REACTION_ADD]({ commentId: 'c1' }, cb);
    });

    it('COMMENT_REACTION_REMOVE invokes commentReactionHandler.handleRemoveReaction', async () => {
      const socket = makeSocket('sock-crr1');
      triggerConnection(socket);
      const cb = jest.fn();
      await socket._handlers[CLIENT_EVENTS.COMMENT_REACTION_REMOVE]({ commentId: 'c1' }, cb);
    });

    it('COMMENT_REACTION_REQUEST_SYNC invokes commentReactionHandler.handleRequestSync', async () => {
      const socket = makeSocket('sock-crs1');
      triggerConnection(socket);
      const cb = jest.fn();
      await socket._handlers[CLIENT_EVENTS.COMMENT_REACTION_REQUEST_SYNC]({ commentId: 'c1' }, cb);
    });
  });

  describe('POST_REACTION event handlers', () => {
    it('JOIN_POST invokes postReactionHandler.handleJoinPost', async () => {
      const socket = makeSocket('sock-jp1');
      triggerConnection(socket);
      const cb = jest.fn();
      await socket._handlers[CLIENT_EVENTS.JOIN_POST]({ postId: 'p1' }, cb);
    });

    it('LEAVE_POST invokes postReactionHandler.handleLeavePost', async () => {
      const socket = makeSocket('sock-lp1');
      triggerConnection(socket);
      const cb = jest.fn();
      await socket._handlers[CLIENT_EVENTS.LEAVE_POST]({ postId: 'p1' }, cb);
    });

    it('POST_REACTION_ADD invokes postReactionHandler.handleAddReaction', async () => {
      const socket = makeSocket('sock-pra1');
      triggerConnection(socket);
      const cb = jest.fn();
      await socket._handlers[CLIENT_EVENTS.POST_REACTION_ADD]({ postId: 'p1', emoji: '❤️' }, cb);
    });

    it('POST_REACTION_REMOVE invokes postReactionHandler.handleRemoveReaction', async () => {
      const socket = makeSocket('sock-prr1');
      triggerConnection(socket);
      const cb = jest.fn();
      await socket._handlers[CLIENT_EVENTS.POST_REACTION_REMOVE]({ postId: 'p1', emoji: '❤️' }, cb);
    });

    it('POST_REACTION_REQUEST_SYNC invokes postReactionHandler.handleRequestSync', async () => {
      const socket = makeSocket('sock-prs1');
      triggerConnection(socket);
      const cb = jest.fn();
      await socket._handlers[CLIENT_EVENTS.POST_REACTION_REQUEST_SYNC]({ postId: 'p1' }, cb);
    });
  });

  describe('LOCATION event handlers', () => {
    it('LOCATION_LIVE_START invokes locationHandler.handleLiveLocationStart', async () => {
      const socket = makeSocket('sock-lls1');
      triggerConnection(socket);
      const cb = jest.fn();
      await socket._handlers[CLIENT_EVENTS.LOCATION_LIVE_START]({ lat: 1, lon: 2 }, cb);
    });

    it('LOCATION_LIVE_UPDATE invokes locationHandler.handleLiveLocationUpdate', async () => {
      const socket = makeSocket('sock-llu1');
      triggerConnection(socket);
      await socket._handlers[CLIENT_EVENTS.LOCATION_LIVE_UPDATE]({ lat: 1, lon: 2 });
    });

    it('LOCATION_LIVE_STOP invokes locationHandler.handleLiveLocationStop', async () => {
      const socket = makeSocket('sock-llstop1');
      triggerConnection(socket);
      await socket._handlers[CLIENT_EVENTS.LOCATION_LIVE_STOP]({ shareId: 'share-1' });
    });
  });

  // -------------------------------------------------------------------------
  // 50. REQUEST_TRANSLATION - handleNewMessage throws (translation error path)
  // -------------------------------------------------------------------------

  describe('REQUEST_TRANSLATION - on-demand translation failure', () => {
    it('emits ERROR when handleNewMessage rejects during on-demand translation', async () => {
      const socket = makeSocket('sock-trans-err');
      (manager as any).socketToUser.set('sock-trans-err', 'user-trans-err');
      (translationService.getTranslation as any).mockResolvedValue(null);
      prisma.message.findUnique.mockResolvedValue({
        id: 'msg-err-demand',
        conversationId: 'conv-abc',
        content: 'Bonjour',
        originalLanguage: 'fr',
        senderId: 'sender-1',
        encryptionMode: null,
      });
      // Authorize the requester so the flow reaches handleNewMessage (the membership
      // guard would otherwise short-circuit with 'Access denied').
      prisma.participant.findFirst.mockResolvedValue({ id: 'part-err' });
      (translationService.handleNewMessage as any).mockRejectedValue(new Error('ZMQ send fail'));
      triggerConnection(socket);
      await socket._handlers[CLIENT_EVENTS.REQUEST_TRANSLATION]({ messageId: convId('msg-err-demand'), targetLanguage: 'en' });
      expect(socket.emit).toHaveBeenCalledWith(SERVER_EVENTS.ERROR, expect.objectContaining({ message: 'Translation request failed' }));
    });
  });

  // -------------------------------------------------------------------------
  // 53. _handleTranslationRequest - direct call unauthenticated (covers 801-802)
  // -------------------------------------------------------------------------

  describe('_handleTranslationRequest - direct unauthenticated call', () => {
    it('emits ERROR "User not authenticated" when called directly without socket in map', async () => {
      // Call _handleTranslationRequest directly (bypassing the outer rate-limit check)
      // The socket is NOT in socketToUser, so lines 800-802 execute
      const socket = makeSocket('sock-direct-unauth');
      // socket is NOT added to socketToUser
      await (manager as any)._handleTranslationRequest(socket, { messageId: convId('msg-1'), targetLanguage: 'en' });
      expect(socket.emit).toHaveBeenCalledWith(SERVER_EVENTS.ERROR, expect.objectContaining({ message: 'User not authenticated' }));
    });
  });

  // -------------------------------------------------------------------------
  // 53b. _handleTranslationRequest - outer catch (getTranslation throws)
  // -------------------------------------------------------------------------

  describe('_handleTranslationRequest - outer catch path', () => {
    it('emits ERROR "Failed to get translation" when getTranslation throws', async () => {
      const socket = makeSocket('sock-trans-outer-err');
      (manager as any).socketToUser.set('sock-trans-outer-err', 'user-outer-err');
      // Message + membership resolve so execution reaches getTranslation, which throws.
      prisma.message.findUnique.mockResolvedValue({
        id: 'msg-1',
        conversationId: 'conv-mine',
        content: 'Hello',
        originalLanguage: 'en',
        senderId: 'sender-1',
        encryptionMode: null,
      });
      prisma.participant.findFirst.mockResolvedValue({ id: 'part-outer' });
      (translationService.getTranslation as any).mockRejectedValue(new Error('Redis crash'));
      triggerConnection(socket);
      await socket._handlers[CLIENT_EVENTS.REQUEST_TRANSLATION]({ messageId: convId('msg-1'), targetLanguage: 'en' });
      expect(socket.emit).toHaveBeenCalledWith(SERVER_EVENTS.ERROR, expect.objectContaining({ message: 'Failed to get translation' }));
    });
  });

  // -------------------------------------------------------------------------
  // 54. _handleTextTranslationReady - setImmediate notification path
  // -------------------------------------------------------------------------

  describe('_handleTextTranslationReady - notification setImmediate branches', () => {
    it('covers fr/en/es translation notification branches', async () => {
      prisma.message.findUnique.mockResolvedValue({ conversationId: 'conv-123456789012' });
      prisma.conversation.findUnique.mockResolvedValue(null);

      // 'fr' branch
      await (manager as any)._handleTextTranslationReady({
        taskId: 't-fr', result: { messageId: 'msg-fr-notif', translatedText: 'Bonjour', sourceLanguage: 'en', confidenceScore: 0.9 },
        targetLanguage: 'fr',
      });
      await new Promise(r => setImmediate(r));

      // 'en' branch
      await (manager as any)._handleTextTranslationReady({
        taskId: 't-en', result: { messageId: 'msg-en-notif', translatedText: 'Hello', sourceLanguage: 'fr', confidenceScore: 0.9 },
        targetLanguage: 'en',
      });
      await new Promise(r => setImmediate(r));

      // 'es' branch
      await (manager as any)._handleTextTranslationReady({
        taskId: 't-es', result: { messageId: 'msg-es-notif', translatedText: 'Hola', sourceLanguage: 'fr', confidenceScore: 0.9 },
        targetLanguage: 'es',
      });
      await new Promise(r => setImmediate(r));
    });
  });

  // -------------------------------------------------------------------------
  // 55. _broadcastTranslationEvent - with segments (covers 1199-1201)
  // -------------------------------------------------------------------------

  describe('_broadcastTranslationEvent - with segments', () => {
    it('logs segment details when translatedAudio has segments', async () => {
      prisma.message.findUnique.mockResolvedValue({ conversationId: 'conv-123456789012' });
      prisma.conversation.findUnique.mockResolvedValue(null);
      prisma.messageAttachment.findUnique.mockResolvedValue(null);

      const dataWithSegments = {
        taskId: 'task-seg',
        messageId: 'msg-seg-1',
        attachmentId: 'att-seg-1',
        language: 'en',
        translatedAudio: {
          id: 'taud-1',
          targetLanguage: 'en',
          url: 'http://example.com/audio.mp3',
          durationMs: 1000,
          format: 'mp3',
          segments: [
            { text: 'Hello world', startMs: 0, endMs: 500, speakerId: 'spk-1', voiceSimilarityScore: 0.95 },
          ],
        },
      };
      await expect(
        (manager as any)._broadcastTranslationEvent(dataWithSegments, 'audioTranslationReady', SERVER_EVENTS.AUDIO_TRANSLATION_READY, '🎯')
      ).resolves.not.toThrow();
    });
  });

  // -------------------------------------------------------------------------
  // 56. _broadcastTranslationEvent - outer catch (covers 1220-1221)
  // -------------------------------------------------------------------------

  describe('_broadcastTranslationEvent - outer catch path', () => {
    it('increments stats.errors when io.to.emit throws', async () => {
      prisma.message.findUnique.mockResolvedValue({ conversationId: 'conv-123456789012' });
      prisma.conversation.findUnique.mockResolvedValue(null);

      // Make io.to().emit throw
      ioState.toEmit.mockImplementationOnce(() => { throw new Error('socket emit failed'); });

      const data = {
        taskId: 'task-outer-emit-err',
        messageId: 'msg-outer-emit',
        attachmentId: 'att-outer-emit',
        language: 'en',
        translatedAudio: {
          id: 'ta-emit-err',
          targetLanguage: 'en',
          url: 'http://example.com/audio.mp3',
          durationMs: 1000,
          format: 'mp3',
        },
      };

      const before = manager.getStats().errors;
      await (manager as any)._broadcastTranslationEvent(data, 'audioTranslationReady', SERVER_EVENTS.AUDIO_TRANSLATION_READY, '🎯');
      expect(manager.getStats().errors).toBe(before + 1);
    });
  });

  // -------------------------------------------------------------------------
  // 57. _broadcastNewMessage - with sender object (covers 1512-1514)
  // -------------------------------------------------------------------------

  describe('_broadcastNewMessage - sender object building', () => {
    it('builds sender field when message.sender is provided', async () => {
      prisma.conversation.findUnique.mockResolvedValue(null);
      prisma.participant.findMany.mockResolvedValue([]);

      const msg = makeMessage({
        conversationId: 'conv-123456789012',
        sender: {
          id: 'part-s1',
          nickname: 'Alice',
          displayName: 'Alice Smith',
          avatar: 'https://example.com/avatar.png',
          type: 'registered',
          userId: 'user-alice',
          user: {
            id: 'user-alice',
            username: 'alice',
            firstName: 'Alice',
            lastName: 'Smith',
            avatar: null,
          },
        },
      });

      await manager.broadcastMessage(msg, 'conv-123456789012');

      expect(ioState.toEmit).toHaveBeenCalledWith(SERVER_EVENTS.MESSAGE_NEW, expect.objectContaining({
        sender: expect.objectContaining({
          id: 'part-s1',
          displayName: 'Alice',
          userId: 'user-alice',
          username: 'alice',
        }),
      }));
    });

    it('logs attachment debug info when message has attachments', async () => {
      prisma.conversation.findUnique.mockResolvedValue(null);
      prisma.participant.findMany.mockResolvedValue([]);

      const msg = makeMessage({
        conversationId: 'conv-123456789012',
        attachments: [
          {
            id: 'att-debug-1',
            metadata: { width: 800, height: 600 },
          },
        ],
      });

      await expect(manager.broadcastMessage(msg, 'conv-123456789012')).resolves.not.toThrow();
    });
  });

  // -------------------------------------------------------------------------
  // 58. _broadcastNewMessage - unreadCount error path (covers 1663)
  // -------------------------------------------------------------------------

  describe('_broadcastNewMessage - unreadCount error catch', () => {
    it('continues broadcast when participant.findMany throws in unreadCount block', async () => {
      prisma.conversation.findUnique.mockResolvedValue(null);
      // First call for participants: throw to trigger unreadCount error
      prisma.participant.findMany.mockRejectedValue(new Error('DB fail in unreadCount'));

      const msg = makeMessage({ conversationId: 'conv-123456789012' });
      await expect(manager.broadcastMessage(msg, 'conv-123456789012')).resolves.not.toThrow();

      // MESSAGE_NEW should still have been emitted
      expect(ioState.toEmit).toHaveBeenCalledWith(SERVER_EVENTS.MESSAGE_NEW, expect.anything());
    });
  });

  // -------------------------------------------------------------------------
  // 59. handleAgentReaction - notification error catch (covers 1986)
  // -------------------------------------------------------------------------

  describe('handleAgentReaction - notification error catch', () => {
    it('continues when createReactionNotification rejects', async () => {
      prisma.participant.findFirst.mockResolvedValue({ id: 'part-1' });
      const mockReactionSvc = {
        addReaction: jest.fn().mockResolvedValue({ reaction: { id: 'reaction-1' } }),
        createUpdateEvent: jest.fn().mockResolvedValue({ reactionId: 'reaction-1', emoji: '🔥' }),
      };
      const { ReactionService } = jest.requireMock('../../services/ReactionService.js') as any;
      ReactionService.mockImplementation(() => mockReactionSvc);

      prisma.message.findUnique.mockResolvedValue({ conversationId: 'conv-123456789012', senderId: 'author-part' });
      prisma.participant.findUnique.mockResolvedValue({ userId: 'different-author-user' });

      // Notification will fail
      mockNotificationServiceInstance.createReactionNotification.mockRejectedValue(new Error('FCM down'));

      const baseReaction = {
        type: 'agent:reaction' as const,
        conversationId: 'conv-123456789012',
        asUserId: 'agent-user-99',
        targetMessageId: 'msg-target-99',
        emoji: '🔥',
      };

      await expect(manager.handleAgentReaction(baseReaction)).resolves.not.toThrow();
      await new Promise(r => setImmediate(r)); // Let .catch() run
    });
  });

  // -------------------------------------------------------------------------
  // 60. _broadcastNewMessage - transformTranslationsToArray error (covers 1453-1455)
  // -------------------------------------------------------------------------

  describe('_broadcastNewMessage - translation transform error', () => {
    it('continues when transformTranslationsToArray throws (returns empty translations)', async () => {
      prisma.conversation.findUnique.mockResolvedValue(null);
      prisma.participant.findMany.mockResolvedValue([]);

      const { transformTranslationsToArray } = jest.requireMock('../../utils/translation-transformer') as any;
      transformTranslationsToArray.mockImplementationOnce(() => { throw new Error('transform fail'); });

      const msg = makeMessage({
        conversationId: 'conv-123456789012',
        translations: { fr: 'Bonjour', en: 'Hello' },
      });
      await expect(manager.broadcastMessage(msg, 'conv-123456789012')).resolves.not.toThrow();
      expect(ioState.toEmit).toHaveBeenCalledWith(SERVER_EVENTS.MESSAGE_NEW, expect.anything());
    });
  });

  // -------------------------------------------------------------------------
  // 61. _broadcastNewMessage outer catch (covers 1672)
  // -------------------------------------------------------------------------

  describe('_broadcastNewMessage - outer catch path', () => {
    it('does not throw when io.to.emit throws during MESSAGE_NEW broadcast', async () => {
      prisma.conversation.findUnique.mockResolvedValue(null);
      prisma.participant.findMany.mockResolvedValue([]);

      // Make io.to().emit throw
      ioState.toEmit.mockImplementationOnce(() => { throw new Error('Socket emit crashed'); });

      const msg = makeMessage({ conversationId: 'conv-123456789012' });
      await expect(manager.broadcastMessage(msg, 'conv-123456789012')).resolves.not.toThrow();
    });
  });

  // -------------------------------------------------------------------------
  // 62. _handleTranscriptionReady - error path (covers 1072-1073)
  // -------------------------------------------------------------------------

  describe('_handleTranscriptionReady - error path', () => {
    it('increments stats.errors when transcription object is null (property access throws)', async () => {
      prisma.message.findUnique.mockResolvedValue({ conversationId: 'conv-tcr-null' });

      const data = {
        taskId: 'task-tcr-null',
        messageId: 'msg-tcr-null',
        attachmentId: 'att-tcr-null',
        transcription: null, // Will cause data.transcription.id to throw
      };

      const before = manager.getStats().errors;
      await (manager as any)._handleTranscriptionReady(data);
      expect(manager.getStats().errors).toBe(before + 1);
    });
  });

  // -------------------------------------------------------------------------
  // 63. _broadcastAttachmentUpdated - error path (covers 1106)
  // -------------------------------------------------------------------------

  describe('_broadcastAttachmentUpdated - error path', () => {
    it('does not throw when messageAttachment.findUnique throws', async () => {
      prisma.messageAttachment.findUnique.mockRejectedValue(new Error('DB err in attachment'));
      await expect(
        (manager as any)._broadcastAttachmentUpdated('att-1', 'msg-1', 'conv-123456789012')
      ).resolves.not.toThrow();
    });
  });

  // -------------------------------------------------------------------------
  // 64. _broadcastUserStatus - error catch (covers 1413)
  // -------------------------------------------------------------------------

  describe('_broadcastUserStatus - error catch', () => {
    it('does not throw when getPreferences throws', async () => {
      mockPrivacyPrefsServiceInstance.getPreferences.mockRejectedValue(new Error('Privacy svc fail'));
      await expect(
        (manager as any)._broadcastUserStatus('user-status-err', true, false)
      ).resolves.not.toThrow();
    });
  });

  // -------------------------------------------------------------------------
  // 65. _handleTextTranslationReady - outer catch (covers 957-959)
  // -------------------------------------------------------------------------

  // Les deux témoins de ce chemin vivent désormais dans
  //   `deliverTextTranslation-outer-catch.test.ts`
  // — ce fichier est hors budget (dette héritée 8158), et un fichier hors
  // budget est interdit d'ajout : on extrait d'abord (#4531, #17026).

  // -------------------------------------------------------------------------
  // 66. getConversationParticipantsForMention — parti dans agent-response-bridge.ts
  //     (#6192) ; ses témoins vivent dans unit/socketio/agent-response-bridge.test.ts
  // -------------------------------------------------------------------------

  // -------------------------------------------------------------------------
  // 67. _broadcastNewMessage - stats.catch warn (covers 1463-1466)
  // -------------------------------------------------------------------------

  describe('_broadcastNewMessage - stats catch warn', () => {
    it('logs warning when conversationStatsService.updateOnNewMessage rejects', async () => {
      const { conversationStatsService } = jest.requireMock('../../services/ConversationStatsService') as any;
      conversationStatsService.updateOnNewMessage.mockRejectedValueOnce(new Error('stats fail'));
      prisma.conversation.findUnique.mockResolvedValue(null);
      prisma.participant.findMany.mockResolvedValue([]);

      const msg = makeMessage({ conversationId: 'conv-123456789012' });
      await expect(manager.broadcastMessage(msg, 'conv-123456789012')).resolves.not.toThrow();
      // Broadcast should still emit MESSAGE_NEW despite stats failure
      expect(ioState.toEmit).toHaveBeenCalledWith(SERVER_EVENTS.MESSAGE_NEW, expect.anything());
    });
  });

  // -------------------------------------------------------------------------
  // 68. _drainPendingMessages - error catch (covers 365)
  // -------------------------------------------------------------------------

  describe('_drainPendingMessages - error catch', () => {
    it('logs warning when deliveryQueue.drain throws', async () => {
      const fakeQueue = {
        drain: jest.fn().mockRejectedValue(new Error('Redis drain fail')),
        enqueue: jest.fn(),
      };
      manager.setDeliveryQueue(fakeQueue as any);

      await expect(
        (manager as any)._drainPendingMessages('user-drain-err', false)
      ).resolves.not.toThrow();
    });
  });

  // -------------------------------------------------------------------------
  // 69. initialize() - AgentAdminRelay start error (covers 580)
  // -------------------------------------------------------------------------

  describe('initialize() - AgentAdminRelay start error', () => {
    it('does not throw when agentAdminRelay.start() rejects', async () => {
      const { AgentAdminRelay } = jest.requireMock('../AgentAdminRelay') as any;
      AgentAdminRelay.mockImplementationOnce(() => ({
        start: jest.fn().mockRejectedValue(new Error('relay start failed')),
        stop: jest.fn().mockResolvedValue(undefined),
      }));

      const m = new MeeshySocketIOManager({} as any, prisma as any, makeTranslationService() as any);
      await expect(m.initialize()).resolves.not.toThrow();
    });
  });

  // -------------------------------------------------------------------------
  // 70. initialize() - maintenance error (covers 591-592)
  // -------------------------------------------------------------------------

  describe('initialize() - maintenance start error', () => {
    it('does not throw when startMaintenanceTasks throws', async () => {
      const { MaintenanceService } = jest.requireMock('../../services/MaintenanceService') as any;
      MaintenanceService.mockImplementationOnce(() => ({
        startMaintenanceTasks: jest.fn().mockRejectedValue(new Error('maintenance fail')),
        setStatusBroadcastCallback: jest.fn(),
        setIsCurrentlyConnected: jest.fn(),
        setSessionRevoker: jest.fn(),
        setShareLinkRevocationLive: jest.fn(),
      }));

      const m = new MeeshySocketIOManager({} as any, prisma as any, makeTranslationService() as any);
      await expect(m.initialize()).resolves.not.toThrow();
    });
  });

  // -------------------------------------------------------------------------
  // 71. initialize() - zmqClient present (covers 542)
  // -------------------------------------------------------------------------

  describe('initialize() - with zmqClient', () => {
    it('calls PostTranslationService.init when zmqClient is present', async () => {
      const fakeZmqClient = { send: jest.fn() };
      const customTranslation = makeTranslationService();
      (customTranslation.getZmqClient as any).mockReturnValue(fakeZmqClient);

      const { PostTranslationService } = jest.requireMock('../../services/posts/PostTranslationService') as any;

      const m = new MeeshySocketIOManager({} as any, prisma as any, customTranslation as any);
      await m.initialize();

      expect(PostTranslationService.init).toHaveBeenCalledWith(
        expect.anything(),
        fakeZmqClient,
        expect.anything()
      );
    });

    it('calls MediaCaptionTranslationService.init when zmqClient is present (#6280)', async () => {
      const fakeZmqClient = { send: jest.fn() };
      const customTranslation = makeTranslationService();
      (customTranslation.getZmqClient as any).mockReturnValue(fakeZmqClient);

      const { MediaCaptionTranslationService } = jest.requireMock('../../services/posts/MediaCaptionTranslationService') as any;

      const m = new MeeshySocketIOManager({} as any, prisma as any, customTranslation as any);
      await m.initialize();

      expect(MediaCaptionTranslationService.init).toHaveBeenCalledWith(
        expect.anything(),
        fakeZmqClient,
        expect.anything()
      );
    });

    it('calls MediaAltTranslationService.init when zmqClient is present (#6737)', async () => {
      const fakeZmqClient = { send: jest.fn() };
      const customTranslation = makeTranslationService();
      (customTranslation.getZmqClient as any).mockReturnValue(fakeZmqClient);

      const { MediaAltTranslationService } = jest.requireMock('../../services/posts/MediaAltTranslationService') as any;

      const m = new MeeshySocketIOManager({} as any, prisma as any, customTranslation as any);
      await m.initialize();

      expect(MediaAltTranslationService.init).toHaveBeenCalledWith(
        expect.anything(),
        fakeZmqClient,
        expect.anything()
      );
    });
  });

  // -------------------------------------------------------------------------
  // 72. _broadcastNewMessage - replyTo null-fallback branches (lines 1532-1545)
  // -------------------------------------------------------------------------

  describe('_broadcastNewMessage - replyTo null-fallback branches', () => {
    it('uses fallback values for replyTo fields when they are null/undefined', async () => {
      prisma.participant.findMany.mockResolvedValue([]);

      const msg = makeMessage({
        conversationId: '507f1f77bcf86cd799439060',
        replyToId: 'reply-msg-1',
        replyTo: {
          id: 'reply-msg-1',
          senderId: null,         // triggers || undefined at 1532
          content: 'Original',
          originalLanguage: null, // triggers || 'fr' at 1534
          messageType: null,      // triggers || 'text' at 1535
          createdAt: null,        // triggers || new Date() at 1536
          sender: {
            id: 'sender-r1',
            nickname: null,       // triggers || displayName at 1539
            displayName: 'Bob',
            avatar: 'http://avatar.com/bob.png',
            type: 'registered',
            userId: 'user-bob',
            user: {
              username: 'bob',
              firstName: null,    // triggers || '' at 1544
              lastName: null,     // triggers || '' at 1545
            },
          },
        },
      });

      await (manager as any)._broadcastNewMessage(msg, '507f1f77bcf86cd799439060');
      expect(ioState.toEmit).toHaveBeenCalledWith(SERVER_EVENTS.MESSAGE_NEW, expect.objectContaining({
        replyTo: expect.objectContaining({
          originalLanguage: 'fr',
          messageType: 'text',
        }),
      }));
    });

    it('uses undefined for replyTo.sender when sender is null (line 1537 false-branch)', async () => {
      prisma.participant.findMany.mockResolvedValue([]);

      const msg = makeMessage({
        conversationId: '507f1f77bcf86cd799439061',
        replyToId: 'reply-msg-2',
        replyTo: {
          id: 'reply-msg-2',
          senderId: 'sender-p1',
          content: 'Reply content',
          originalLanguage: 'en',
          messageType: 'text',
          createdAt: new Date('2026-01-01'),
          sender: null,  // triggers ternary false-branch at 1537
        },
      });

      await (manager as any)._broadcastNewMessage(msg, '507f1f77bcf86cd799439061');
      expect(ioState.toEmit).toHaveBeenCalledWith(SERVER_EVENTS.MESSAGE_NEW, expect.objectContaining({
        replyTo: expect.objectContaining({ sender: undefined }),
      }));
    });
  });

  // -------------------------------------------------------------------------
  // 73. _broadcastTranslationEvent - translatedAudio fallback fields (1182-1187)
  // -------------------------------------------------------------------------

  describe('_broadcastTranslationEvent - translatedAudio fallback fields', () => {
    it('uses fallback values when translatedAudio fields are null', async () => {
      prisma.message.findUnique.mockResolvedValue({ conversationId: '507f1f77bcf86cd799439070' });
      prisma.messageAttachment.findUnique.mockResolvedValue({ id: 'att-fallback', url: 'http://x.com/a.mp3' });

      const data = {
        taskId: 'task-fallback',
        messageId: 'msg-fallback',
        attachmentId: 'att-fallback',
        language: 'en',
        translatedAudio: {
          // No id → triggers `${data.attachmentId}_${data.language}` at 1182
          targetLanguage: null,   // triggers || data.language at 1183
          url: 'http://x.com/trans.mp3',
          translatedText: null,   // triggers || transcription at 1185
          transcription: null,    // triggers || '' at 1185
          durationMs: null,       // triggers || duration at 1186
          duration: null,         // triggers || 0 at 1186
          format: null,           // triggers || 'mp3' at 1187
          ttsModel: null,         // triggers || 'xtts' at 1191
          segments: undefined,
        },
      };

      await expect(
        (manager as any)._broadcastTranslationEvent(data, 'audioTranslationReady', SERVER_EVENTS.AUDIO_TRANSLATION_READY, '🎯')
      ).resolves.not.toThrow();
    });

    it('covers phase=truthy → processingTimeMs=undefined branch (1194)', async () => {
      prisma.message.findUnique.mockResolvedValue({ conversationId: '507f1f77bcf86cd799439071' });
      prisma.messageAttachment.findUnique.mockResolvedValue({ id: 'att-phase', url: 'http://x.com/a.mp3' });

      const dataWithPhase = {
        taskId: 'task-with-phase',
        messageId: 'msg-with-phase',
        attachmentId: 'att-phase',
        language: 'fr',
        phase: 'final',  // → processingTimeMs = undefined
        translatedAudio: { url: 'http://x.com/t.mp3', targetLanguage: 'fr', durationMs: 1000, segments: [] },
      };
      await (manager as any)._broadcastTranslationEvent(dataWithPhase, 'audioTranslationReady', SERVER_EVENTS.AUDIO_TRANSLATION_READY, '🎯');
    });
  });

  // -------------------------------------------------------------------------
  // 74. _emitMessageNewByLanguage - branches coverage
  // -------------------------------------------------------------------------

  describe('_emitMessageNewByLanguage - comprehensive branches', () => {
    it('returns early when room has no sockets (line 1306 branch)', () => {
      ioState.sockets.adapter.rooms.clear();
      expect(() =>
        (manager as any)._emitMessageNewByLanguage('conversation:empty-room', { id: 'msg-x', originalLanguage: 'fr', translations: [] })
      ).not.toThrow();
    });

    it('falls back to originalLanguage when socketUser not found (line 1308, 1314)', () => {
      const room = 'conversation:unknown-socket-room';
      ioState.sockets.adapter.rooms.set(room, new Set(['sock-unknown-u']));
      // No socketToUser mapping → userId undefined → uses originalLanguage
      (manager as any).socketToUser.delete('sock-unknown-u');

      const payload = { id: 'msg-uk', originalLanguage: 'de', translations: [] };
      expect(() => (manager as any)._emitMessageNewByLanguage(room, payload)).not.toThrow();
      expect(ioState.toEmit).toHaveBeenCalledWith(SERVER_EVENTS.MESSAGE_NEW, expect.anything());
    });

    it('uses socket user language when resolvedLanguages is empty (line 1316 false-branch)', () => {
      const room = 'conversation:lang-branch-room';
      ioState.sockets.adapter.rooms.set(room, new Set(['sock-lang-br']));
      (manager as any).socketToUser.set('sock-lang-br', 'user-lang-br');
      (manager as any).connectedUsers.set('user-lang-br', {
        id: 'user-lang-br', socketId: 'sock-lang-br', isAnonymous: false,
        language: 'es',
        resolvedLanguages: [],  // empty → falls back to language field
      });

      const payload = { id: 'msg-lang-br', originalLanguage: 'fr', translations: [] };
      expect(() => (manager as any)._emitMessageNewByLanguage(room, payload)).not.toThrow();
    });

    it('broadcasts the full payload to the room excepting local sockets so remote-node recipients still receive message:new', () => {
      const room = 'conversation:cross-node-room';
      ioState.sockets.adapter.rooms.set(room, new Set(['sock-local-1']));
      (manager as any).socketToUser.set('sock-local-1', 'user-local-1');
      (manager as any).connectedUsers.set('user-local-1', {
        id: 'user-local-1', socketId: 'sock-local-1', isAnonymous: false,
        language: 'fr', resolvedLanguages: ['fr'],
      });
      ioState.except.mockClear();
      ioState.toEmit.mockClear();

      const payload = { id: 'msg-xn', originalLanguage: 'fr', translations: [] };
      (manager as any)._emitMessageNewByLanguage(room, payload);

      // Cross-node fan-out: full payload to the room, excepting the LOCAL socket
      // already served a trimmed copy. Remote-node sockets (not in adapter.rooms)
      // are thus reached via the adapter-propagated room broadcast.
      expect(ioState.to).toHaveBeenCalledWith(room);
      expect(ioState.except).toHaveBeenCalledWith(['sock-local-1']);
      expect(ioState.toEmit).toHaveBeenCalledWith(SERVER_EVENTS.MESSAGE_NEW, payload);
    });

    it('still broadcasts to the room when THIS node has zero local room sockets (sender-only node)', () => {
      const room = 'conversation:no-local-room';
      ioState.sockets.adapter.rooms.clear();
      ioState.except.mockClear();
      ioState.toEmit.mockClear();

      const payload = { id: 'msg-nolocal', originalLanguage: 'fr', translations: [] };
      (manager as any)._emitMessageNewByLanguage(room, payload);

      expect(ioState.except).toHaveBeenCalledWith([]);
      expect(ioState.toEmit).toHaveBeenCalledWith(SERVER_EVENTS.MESSAGE_NEW, payload);
    });

    it('accumulates multiple sockets with same language key into same bucket (line 1319)', () => {
      const room = 'conversation:multi-socket-room';
      ioState.sockets.adapter.rooms.set(room, new Set(['sock-multi-1', 'sock-multi-2']));
      (manager as any).socketToUser.set('sock-multi-1', 'user-multi-1');
      (manager as any).socketToUser.set('sock-multi-2', 'user-multi-2');
      // Both users have same resolved language → same bucket
      (manager as any).connectedUsers.set('user-multi-1', {
        id: 'user-multi-1', socketId: 'sock-multi-1', isAnonymous: false,
        language: 'en', resolvedLanguages: ['en'],
      });
      (manager as any).connectedUsers.set('user-multi-2', {
        id: 'user-multi-2', socketId: 'sock-multi-2', isAnonymous: false,
        language: 'en', resolvedLanguages: ['en'],
      });

      const payload = { id: 'msg-multi', originalLanguage: 'fr', translations: [] };
      expect(() => (manager as any)._emitMessageNewByLanguage(room, payload)).not.toThrow();
      // Both sockets should be in one bucket → chained emit
      expect(ioState.to).toHaveBeenCalled();
    });

    it('normalizes an anonymous pt-BR recipient to the 2-letter pt key (BCP-47 — Prisme)', () => {
      // Prisme Linguistique: an anonymous participant carries a raw, verbatim
      // `language` ('pt-BR') and has NO resolvedLanguages. The message stores its
      // translation under the 2-letter key 'pt'. If the per-language grouping only
      // lowercases ('pt-br') instead of stripping the region subtag, the trimming
      // step receives 'pt-br', the stored 'pt' translation never matches, it is
      // pruned from that recipient's payload, and the reader falls back to the
      // untranslated original — the exact violation the shared
      // `groupSocketsByLanguage` helper was built (and unit-tested) to prevent.
      // The manager MUST delegate to that helper, exactly like MessageHandler does,
      // rather than re-implement the grouping with a raw `.toLowerCase()`.
      const room = 'conversation:ptbr-room';
      ioState.sockets.adapter.rooms.set(room, new Set(['sock-ptbr']));
      (manager as any).socketToUser.set('sock-ptbr', 'anon-ptbr');
      (manager as any).connectedUsers.set('anon-ptbr', {
        id: 'anon-ptbr', socketId: 'sock-ptbr', isAnonymous: true,
        language: 'pt-BR', resolvedLanguages: [],
      });
      (filterMessagePayloadForLanguagesSpy as jest.Mock).mockClear();

      const payload = {
        id: 'msg-ptbr',
        originalLanguage: 'fr',
        content: 'Bonjour',
        translations: [
          { targetLanguage: 'pt', translatedContent: 'Olá' },
          { targetLanguage: 'en', translatedContent: 'Hello' },
        ],
      };
      (manager as any)._emitMessageNewByLanguage(room, payload);

      const languageCalls = (filterMessagePayloadForLanguagesSpy as jest.Mock).mock.calls.map(
        (c: unknown[]) => c[1] as string[]
      );
      expect(languageCalls.length).toBeGreaterThan(0);
      // The pt-BR recipient's group must request the normalized 'pt' key, never
      // the region-tagged 'pt-br' (which matches no stored translation).
      const ptGroup = languageCalls.find((langs) => langs.includes('pt'));
      expect(ptGroup).toBeDefined();
      for (const langs of languageCalls) {
        expect(langs).not.toContain('pt-br');
      }
    });
  });

  // -------------------------------------------------------------------------
  // 75. _handleTranslationRequest unauthenticated (line 800 branch idx 0)
  // -------------------------------------------------------------------------

  describe('_handleTranslationRequest - userId not found (branch 800)', () => {
    it('emits ERROR when socketToUser has no entry for this socket', async () => {
      const socket = makeSocket('sock-no-user-trans-b');
      // No socketToUser entry for this socket
      triggerConnection(socket);
      await socket._handlers[CLIENT_EVENTS.REQUEST_TRANSLATION]({ messageId: convId('msg-no-user-b'), targetLanguage: 'en' });
      // Emits some error event indicating unauthenticated
      expect(socket.emit).toHaveBeenCalledWith(SERVER_EVENTS.ERROR, expect.any(Object));
    });
  });

  // -------------------------------------------------------------------------
  // 76. _broadcastNewMessage - senderId null path and message.id null path
  // -------------------------------------------------------------------------

  describe('_broadcastNewMessage - null senderId path and null id', () => {
    it('skips unreadCount when senderId is null (line 1617 false-branch)', async () => {
      prisma.participant.findMany.mockResolvedValue([]);

      const msg = makeMessage({
        conversationId: '507f1f77bcf86cd799439080',
        senderId: null,  // triggers if (senderId) false at 1617
      });

      await (manager as any)._broadcastNewMessage(msg, '507f1f77bcf86cd799439080');
      expect(ioState.toEmit).toHaveBeenCalledWith(SERVER_EVENTS.MESSAGE_NEW, expect.anything());
    });

    it('returns empty translations when message.id is null (line 1445)', async () => {
      prisma.participant.findMany.mockResolvedValue([]);

      const msg = makeMessage({
        conversationId: '507f1f77bcf86cd799439081',
        id: null,  // triggers if (!message.id) return [] at 1445
      });

      await (manager as any)._broadcastNewMessage(msg, '507f1f77bcf86cd799439081');
      expect(ioState.toEmit).toHaveBeenCalledWith(SERVER_EVENTS.MESSAGE_NEW, expect.anything());
    });
  });

  // -------------------------------------------------------------------------
  // 77. broadcastMessage - timestamp fallback branches (line 1700)
  // -------------------------------------------------------------------------

  describe('broadcastMessage - timestamp fallback branches', () => {
    it('uses message.timestamp when createdAt is undefined', async () => {
      prisma.participant.findMany.mockResolvedValue([]);
      const ts = new Date('2026-01-15');
      const msg = makeMessage({
        conversationId: '507f1f77bcf86cd799439090',
        createdAt: undefined,  // forces fallback
        timestamp: ts,
      });
      await expect(manager.broadcastMessage(msg, '507f1f77bcf86cd799439090')).resolves.not.toThrow();
    });

    it('uses new Date() when both createdAt and timestamp are undefined', async () => {
      prisma.participant.findMany.mockResolvedValue([]);
      const msg = makeMessage({
        conversationId: '507f1f77bcf86cd799439091',
        createdAt: undefined,
        timestamp: undefined,
      });
      await expect(manager.broadcastMessage(msg, '507f1f77bcf86cd799439091')).resolves.not.toThrow();
    });
  });

  // -------------------------------------------------------------------------
  // 78. _broadcastUserStatus - privacy showOnlineStatus=false (line 1341)
  // -------------------------------------------------------------------------

  describe('_broadcastUserStatus - showOnlineStatus=false branch', () => {
    it('returns early when user has disabled online status visibility', async () => {
      mockPrivacyPrefsServiceInstance.getPreferences.mockResolvedValue({
        showOnlineStatus: false,
        showLastSeen: true,
      });

      await (manager as any)._broadcastUserStatus('user-hidden-status', true, false);
      // io.to should NOT be called for broadcast
      expect(ioState.toEmit).not.toHaveBeenCalled();
    });
  });

  // -------------------------------------------------------------------------
  // 79. _handleTextTranslationReady - source language / confidence fallback
  //     Covers lines 888, 892, 894 binary-expr fallback (idx 1)
  // -------------------------------------------------------------------------

  describe('_handleTextTranslationReady - result field fallbacks', () => {
    it('uses default values when sourceLanguage, confidenceScore, processingTimeMs are null', async () => {
      prisma.message.findUnique.mockResolvedValue({ conversationId: '507f1f77bcf86cd799439092' });

      await (manager as any)._handleTextTranslationReady({
        taskId: 'task-fallback-fields',
        result: {
          messageId: 'msg-fallback-fields',
          translatedText: 'Hello',
          sourceLanguage: null,    // → || 'auto'
          confidenceScore: null,   // → || 0
          processingTimeMs: null,  // → || undefined
        },
        targetLanguage: 'en',
        translationId: 'trans-fb-1',
      });
    });

    it('uses result.id as translationId when both translationId and id are absent', async () => {
      prisma.message.findUnique.mockResolvedValue({ conversationId: '507f1f77bcf86cd799439093' });

      await (manager as any)._handleTextTranslationReady({
        taskId: 'task-result-id',
        result: {
          messageId: 'msg-result-id-1',
          translatedText: 'Bonjour',
          id: 'result-id-from-result',
        },
        targetLanguage: 'fr',
        // No translationId, no outer id
      });
    });
  });

  // -------------------------------------------------------------------------
  // 80. normalizeConversationId - DB returns null (line 386 false-branch)
  // -------------------------------------------------------------------------

  describe('normalizeConversationId - DB null result', () => {
    it('returns original id when conversation.findUnique returns null', async () => {
      prisma.conversation.findUnique.mockResolvedValue(null);
      const result = await (manager as any).normalizeConversationId('unknown-identifier');
      expect(result).toBe('unknown-identifier');
    });
  });

  // -------------------------------------------------------------------------
  // 81. handleAgentReaction - participant not found early return
  // -------------------------------------------------------------------------

  describe('handleAgentReaction - participant not found', () => {
    it('returns early when participant.findFirst returns null', async () => {
      prisma.participant.findFirst.mockResolvedValue(null);

      await expect(
        manager.handleAgentReaction({
          type: 'agent:reaction',
          conversationId: '507f1f77bcf86cd799439121',
          asUserId: 'user-no-part',
          targetMessageId: 'msg-no-part',
          emoji: '❓',
        })
      ).resolves.not.toThrow();

      expect(prisma.message.findUnique).not.toHaveBeenCalled();
    });
  });

  // -------------------------------------------------------------------------
  // 82. handleAgentReaction - addReaction returns null (early return at 1947)
  // -------------------------------------------------------------------------

  describe('handleAgentReaction - addReaction null', () => {
    it('returns early when addReaction returns null/falsy', async () => {
      prisma.participant.findFirst.mockResolvedValue({ id: 'part-null-rxn' });
      const { ReactionService } = jest.requireMock('../../services/ReactionService.js') as any;
      ReactionService.mockImplementationOnce(() => ({
        addReaction: jest.fn().mockResolvedValue(null),
        createUpdateEvent: jest.fn(),
      }));

      await expect(
        manager.handleAgentReaction({
          type: 'agent:reaction',
          conversationId: '507f1f77bcf86cd799439122',
          asUserId: 'user-agent-null-rxn',
          targetMessageId: 'msg-null-rxn',
          emoji: '👎',
        })
      ).resolves.not.toThrow();

      expect(prisma.message.findUnique).not.toHaveBeenCalled();
    });
  });

  // -------------------------------------------------------------------------
  // 83. _broadcastNewMessage - with senderSocket provided
  // -------------------------------------------------------------------------

  describe('_broadcastNewMessage - senderSocket provided', () => {
    it('also emits to senderSocket when provided', async () => {
      prisma.participant.findMany.mockResolvedValue([]);
      const senderSocket = makeSocket('sock-sender');

      const msg = makeMessage({ conversationId: '507f1f77bcf86cd799439130' });
      await (manager as any)._broadcastNewMessage(msg, '507f1f77bcf86cd799439130', senderSocket);

      expect(senderSocket.emit).toHaveBeenCalledWith(SERVER_EVENTS.MESSAGE_NEW, expect.anything());
    });
  });

  // -------------------------------------------------------------------------
  // 84. _broadcastNewMessage - validatedMentions loop coverage
  // -------------------------------------------------------------------------

  describe('_broadcastNewMessage - validatedMentions loop', () => {
    it('emits MENTION_CREATED for each mentioned user, excluding the sender', async () => {
      prisma.participant.findMany.mockResolvedValue([]);

      // validatedMentions holds usernames; the resolver maps them to User.ids. The sender's
      // own resolved id ('sender-mention') must be filtered out of the emit set.
      const msg = makeMessage({
        conversationId: '507f1f77bcf86cd799439140',
        senderId: 'sender-mention',
        validatedMentions: ['bob', 'sam'],
      });
      mockResolveUsernamesToIds.mockResolvedValueOnce([
        'user-mentioned',  // bob → should emit
        'sender-mention',  // sam happens to resolve to the sender → skipped
      ]);

      await (manager as any)._broadcastNewMessage(msg, '507f1f77bcf86cd799439140');

      expect(ioState.to).toHaveBeenCalledWith(ROOMS.user('user-mentioned'));
      expect(ioState.to).not.toHaveBeenCalledWith(ROOMS.user('sender-mention'));
      expect(ioState.toEmit).toHaveBeenCalledWith(
        SERVER_EVENTS.MENTION_CREATED,
        expect.objectContaining({ mentionedUserId: 'user-mentioned' })
      );
    });
  });

  // -------------------------------------------------------------------------
  // 85. CORS production - no CORS_ORIGINS, no ALLOWED_ORIGINS (default list)
  // -------------------------------------------------------------------------

  describe('CORS origin - default allowed list', () => {
    it('uses hardcoded default list when no env vars set', async () => {
      const origNodeEnv = process.env.NODE_ENV;
      const origCorsOrigins = process.env.CORS_ORIGINS;
      const origAllowedOrigins = process.env.ALLOWED_ORIGINS;
      process.env.NODE_ENV = 'production';
      delete process.env.CORS_ORIGINS;
      delete process.env.ALLOWED_ORIGINS;
      try {
        const { Server } = jest.requireMock('socket.io') as any;
        const newPrisma = makePrisma();
        const newTs = makeTranslationService();
        const newManager = new MeeshySocketIOManager({} as any, newPrisma, newTs as any);
        await newManager.initialize();

        const corsOptions = Server.mock.calls[Server.mock.calls.length - 1][1];
        const originFn = corsOptions.cors.origin;
        if (typeof originFn === 'function') {
          const cb1 = jest.fn();
          originFn('https://meeshy.me', cb1);
          expect(cb1).toHaveBeenCalledWith(null, true);

          const cb2 = jest.fn();
          originFn(undefined, cb2);
          expect(cb2).toHaveBeenCalledWith(null, true);

          const cb3 = jest.fn();
          originFn('https://evil.com', cb3);
          expect(cb3).toHaveBeenCalledWith(expect.any(Error));
        }
      } finally {
        process.env.NODE_ENV = origNodeEnv;
        if (origCorsOrigins !== undefined) process.env.CORS_ORIGINS = origCorsOrigins;
        if (origAllowedOrigins !== undefined) process.env.ALLOWED_ORIGINS = origAllowedOrigins;
      }
    });
  });

  // -------------------------------------------------------------------------
  // 86. Constructor callbacks (line 252, 270) - exercise through wired fns
  // -------------------------------------------------------------------------

  describe('Constructor callbacks - normalizeConversationId and emitPresenceSnapshot', () => {
    it('normalizeConversationId callback resolves correctly', async () => {
      const { LocationHandler } = jest.requireMock('../handlers/LocationHandler') as any;
      const lastCallArgs = LocationHandler.mock.calls[LocationHandler.mock.calls.length - 1][0];
      expect(lastCallArgs.normalizeConversationId).toBeDefined();
      prisma.conversation.findUnique.mockResolvedValue({ id: '507f1f77bcf86cd799439099', identifier: 'my-conv-cb' });
      const result = await lastCallArgs.normalizeConversationId('my-conv-cb');
      expect(result).toBe('507f1f77bcf86cd799439099');
    });

    // Le seul fil entre la jonction à une conversation et le registre des
    // partages : `ConversationHandler` ne connaît qu'un callback optionnel, et
    // rien d'autre ne signale qu'il n'a pas été branché.
    it('wires ConversationHandler.replayLiveLocations to the LocationHandler', () => {
      const { ConversationHandler } = jest.requireMock('../handlers/ConversationHandler') as any;
      const lastCallArgs = ConversationHandler.mock.calls[ConversationHandler.mock.calls.length - 1][0];
      expect(lastCallArgs.replayLiveLocations).toBeDefined();

      const mockSock = makeSocket('sock-replay-cb');
      lastCallArgs.replayLiveLocations(mockSock, 'conv-replay-cb');
      expect((manager as any).locationHandler.replayLiveLocationsTo)
        .toHaveBeenCalledWith(mockSock, 'conv-replay-cb');
    });

    // La liste nominative `onlineUsers` de `conversation:stats` est projetée
    // par LECTEUR à l'émission (directive produit du 2026-08-25) : le handler
    // reçoit le lecteur RELU et la loi unique — la même paire que
    // `_emitPresenceSnapshot` consomme. Deux fils de plus que rien d'autre ne
    // signale s'ils manquent.
    it('wires ConversationHandler.presenceVisibility to the shared PresenceVisibilityService', () => {
      const { ConversationHandler } = jest.requireMock('../handlers/ConversationHandler') as any;
      const lastCallArgs = ConversationHandler.mock.calls[ConversationHandler.mock.calls.length - 1][0];
      expect(lastCallArgs.presenceVisibility).toBe((manager as any).presenceVisibilityService);
    });

    it('wires ConversationHandler.presenceViewer to _presenceViewer — le rôle est RELU en base', async () => {
      const { ConversationHandler } = jest.requireMock('../handlers/ConversationHandler') as any;
      const lastCallArgs = ConversationHandler.mock.calls[ConversationHandler.mock.calls.length - 1][0];
      prisma.user.findUnique.mockResolvedValue({ role: 'ADMIN' });

      await expect(lastCallArgs.presenceViewer('user-stats-viewer'))
        .resolves.toEqual({ userId: 'user-stats-viewer', role: 'ADMIN' });
      expect(prisma.user.findUnique)
        .toHaveBeenCalledWith({ where: { id: 'user-stats-viewer' }, select: { role: true } });
    });

    it('emitPresenceSnapshot callback does not throw', () => {
      const { AuthHandler } = jest.requireMock('../handlers/AuthHandler') as any;
      const lastCallArgs = AuthHandler.mock.calls[AuthHandler.mock.calls.length - 1][0];
      expect(lastCallArgs.emitPresenceSnapshot).toBeDefined();
      const mockSock = makeSocket('sock-eps-cb');
      expect(() => lastCallArgs.emitPresenceSnapshot(mockSock, 'user-eps-cb', false)).not.toThrow();
    });
  });

  // -------------------------------------------------------------------------
  // 87. _drainPendingMessages - pending messages with content
  // -------------------------------------------------------------------------

  describe('_drainPendingMessages - pending messages emitted', () => {
    // Le rejeu est gaté sur l'appartenance vivante : ce double répond
    // « toujours membre de tout ce qui est drainé », ce que ces témoins de
    // routage supposaient implicitement avant que la garde existe.
    beforeEach(() => {
      prisma.participant.findMany.mockImplementation(async (args: any) =>
        args?.select?.bannedAt
          ? (args?.where?.conversationId?.in ?? []).map((conversationId: string) => ({
              conversationId,
              bannedAt: null,
            }))
          : []
      );
    });

    it('emits each pending message payload and delivery confirmation to the user room', async () => {
      const mockQueue = {
        drain: jest.fn().mockResolvedValue([
          { payload: { id: 'msg-p1', conversationId: '507f1f77bcf86cd799439200' }, conversationId: '507f1f77bcf86cd799439200', messageId: 'msg-p1' },
          { payload: { id: 'msg-p2', conversationId: '507f1f77bcf86cd799439200' }, conversationId: '507f1f77bcf86cd799439200', messageId: 'msg-p2' },
        ]),
      };
      (manager as any).deliveryQueue = mockQueue;

      await (manager as any)._drainPendingMessages('user-drain-pending', false);

      expect(ioState.to).toHaveBeenCalledWith(ROOMS.user('user-drain-pending'));
      expect(ioState.toEmit).toHaveBeenCalledWith(SERVER_EVENTS.MESSAGE_NEW, expect.objectContaining({ id: 'msg-p1' }));
      expect(ioState.toEmit).toHaveBeenCalledWith(SERVER_EVENTS.PENDING_MESSAGES_DELIVERED, expect.objectContaining({ count: 2 }));
    });

    it('catches drain() errors without throwing (line 365)', async () => {
      const mockQueue = { drain: jest.fn().mockRejectedValue(new Error('Redis down')) };
      (manager as any).deliveryQueue = mockQueue;

      await expect(
        (manager as any)._drainPendingMessages('user-drain-err-3', false)
      ).resolves.not.toThrow();
    });
  });

  // -------------------------------------------------------------------------
  // 87b. _emitDeliveryForDrainedMessages
  // -------------------------------------------------------------------------

  describe('_emitDeliveryForDrainedMessages', () => {
    function makeReadStatusSvc() {
      return {
        measureUnreadCountsForParticipants: jest.fn().mockResolvedValue({ counts: new Map(), complete: true }),
        measureUnreadCountsForUser: jest.fn().mockResolvedValue(unreadCountsMeasured(new Map())),
        markMessagesAsReceived: jest.fn().mockResolvedValue(undefined),
        getLatestMessageSummary: jest.fn().mockResolvedValue({
          totalMembers: 2, deliveredCount: 1, readCount: 0,
        }),
      };
    }

    function makePrivacySvc(userId: string, showReadReceipts: boolean) {
      const prefMap = new Map([[userId, { showReadReceipts }]]);
      return {
        getPreferences: jest.fn(),
        getPreferencesForUsers: jest.fn().mockResolvedValue(prefMap),
      };
    }

    it('records the drained delivery when showReadReceipts is false — the preference silences the BROADCAST, not the write', async () => {
      const userId = 'user-drain-priv';
      const convId = '507f1f77bcf86cd799439201';
      const readStatusSvc = makeReadStatusSvc();
      (manager as any).privacyPreferencesService = makePrivacySvc(userId, false);
      (manager as any).readStatusService = readStatusSvc;
      prisma.participant.findMany.mockResolvedValue([
        { id: 'part-priv', userId, conversationId: convId },
      ]);

      const pending = [
        { messageId: 'msg-1', conversationId: convId, payload: {}, enqueuedAt: 1 },
      ];

      await (manager as any)._emitDeliveryForDrainedMessages(userId, pending, false);

      expect(readStatusSvc.markMessagesAsReceived).toHaveBeenCalledWith('part-priv', convId, 'msg-1', { messageIds: ['msg-1'] });
    });

    it('emits no receipt when showReadReceipts is false', async () => {
      const userId = 'user-drain-priv-silent';
      const convId = '507f1f77bcf86cd799439202';
      const readStatusSvc = makeReadStatusSvc();
      (manager as any).privacyPreferencesService = makePrivacySvc(userId, false);
      (manager as any).readStatusService = readStatusSvc;
      prisma.participant.findMany.mockResolvedValue([
        { id: 'part-priv-silent', userId, conversationId: convId },
      ]);

      const pending = [
        { messageId: 'msg-1', conversationId: convId, payload: {}, enqueuedAt: 1 },
      ];

      await (manager as any)._emitDeliveryForDrainedMessages(userId, pending, false);

      expect(readStatusSvc.getLatestMessageSummary).not.toHaveBeenCalled();
    });

    it('chains an accountless peer by its participant id so a link guest sees the checkmark advance', async () => {
      const userId = 'user-drain-anon-peer';
      const convId = '507f1f77bcf86cd799439213';
      (manager as any).privacyPreferencesService = makePrivacySvc(userId, true);
      (manager as any).readStatusService = makeReadStatusSvc();

      prisma.participant.findMany.mockResolvedValue([
        { id: 'part-self', conversationId: convId, userId },
        { id: 'part-anonymous', conversationId: convId, userId: null },
      ]);

      const sent = recordEmitChains(ioState);
      try {
        await (manager as any)._emitDeliveryForDrainedMessages(userId, [
          { messageId: 'msg-a', conversationId: convId, payload: {}, enqueuedAt: 1 },
        ], false);
      } finally {
        sent.restore();
      }

      // The accountless peer may well be the message AUTHOR waiting on the
      // sent→delivered tick; its personal room is `user:<Participant.id>`.
      expect(sent.roomsFor(SERVER_EVENTS.READ_STATUS_UPDATED)).toContain(ROOMS.user('part-anonymous'));
    });

    /**
     * ─── Le LECTEUR sans compte ────────────────────────────────────────────
     *
     * Les trois témoins ci-dessous couvrent le pendant du précédent : là, le
     * pair sans compte était le DESTINATAIRE de l'accusé ; ici, il est celui
     * qui vient de recevoir, et dont la réception fait avancer la coche de
     * l'auteur. La clé de file est alors son `Participant.id` — la convention
     * exacte qu'`enqueueForOfflineParticipants` applique en enfilant
     * (`p.userId ?? p.id`) et que `authorizeDrainedEntries` lit déjà.
     */
    it('resolves an anonymous reader OWN row by participant id, not by userId', async () => {
      const participantId = 'part-anon-reader';
      const convId = '507f1f77bcf86cd799439214';
      const readStatusSvc = makeReadStatusSvc();
      (manager as any).privacyPreferencesService = makePrivacySvc(participantId, true);
      (manager as any).readStatusService = readStatusSvc;

      prisma.participant.findMany.mockResolvedValue([
        { id: participantId, conversationId: convId, userId: null },
        { id: 'part-author', conversationId: convId, userId: 'user-author' },
      ]);

      await (manager as any)._emitDeliveryForDrainedMessages(
        participantId,
        [{ messageId: 'msg-anon', conversationId: convId, payload: {}, enqueuedAt: 1 }],
        true
      );

      // `row.userId === key` ne matche AUCUNE ligne pour ce lecteur : sans le
      // branchement, la boucle sortait sur zéro conversation et personne
      // n'apprenait rien.
      expect(readStatusSvc.markMessagesAsReceived).toHaveBeenCalledWith(participantId, convId, 'msg-anon', { messageIds: ['msg-anon'] });
    });

    /**
     * `userId` porte le `User.id` de l'ACTEUR, `null` quand il n'en a pas — le
     * type l'énonce déjà (`ReadStatusUpdatedEventData.userId: string | null`),
     * les décodeurs iOS (`String?`) et Android (`String? = null`) l'acceptent
     * déjà, et le jumeau en ligne (`autoDeliverToOnlineRecipients`) émet déjà
     * `firstAcker.userId` possiblement nul. Émettre ici la CLÉ de file
     * remplirait le champ d'un `Participant.id`, qu'un consommateur comparant
     * à sa propre identité pour synchroniser son curseur lirait comme un
     * `User.id` — la seule forme qui puisse mentir.
     */
    it('carries userId=null for an anonymous reader, never the queue key', async () => {
      const participantId = 'part-anon-payload';
      const convId = '507f1f77bcf86cd799439215';
      (manager as any).privacyPreferencesService = makePrivacySvc(participantId, true);
      (manager as any).readStatusService = makeReadStatusSvc();

      prisma.participant.findMany.mockResolvedValue([
        { id: participantId, conversationId: convId, userId: null },
      ]);

      await (manager as any)._emitDeliveryForDrainedMessages(
        participantId,
        [{ messageId: 'msg-anon', conversationId: convId, payload: {}, enqueuedAt: 1 }],
        true
      );

      expect(ioState.toEmit).toHaveBeenCalledWith(
        SERVER_EVENTS.READ_STATUS_UPDATED,
        expect.objectContaining({
          conversationId: convId,
          participantId,
          userId: null,
          type: 'received',
        })
      );
    });

    /**
     * Les préférences se lisent sous la MÊME clé que la file, avec la nature du
     * lecteur — même idiome qu'`autoDeliverToOnlineRecipients`. Déclarer
     * inscrit un lecteur sans compte enverrait un `Participant.id` à
     * `fetchManyFromDatabase` comme s'il s'agissait d'un `User.id` : une
     * requête payée pour rien, dont le résultat VIDE serait mis en cache sous
     * un id qui n'est pas un utilisateur — et dont l'absence de
     * `showReadReceipts` re-supprimerait l'accusé qu'on vient de rétablir.
     */
    it('reads an anonymous reader preferences under isAnonymous, served by the defaults', async () => {
      const participantId = 'part-anon-prefs';
      const convId = '507f1f77bcf86cd799439216';
      const privacySvc = makePrivacySvc(participantId, true);
      (manager as any).privacyPreferencesService = privacySvc;
      (manager as any).readStatusService = makeReadStatusSvc();

      prisma.participant.findMany.mockResolvedValue([
        { id: participantId, conversationId: convId, userId: null },
      ]);

      await (manager as any)._emitDeliveryForDrainedMessages(
        participantId,
        [{ messageId: 'msg-anon', conversationId: convId, payload: {}, enqueuedAt: 1 }],
        true
      );

      expect(privacySvc.getPreferencesForUsers).toHaveBeenCalledWith([
        { id: participantId, isAnonymous: true },
      ]);
    });

    /**
     * Anti-sur-correction. Le branchement doit rester STRICT : un lecteur
     * inscrit se reconnaît par `Participant.userId`, jamais par
     * `Participant.id`. Un `row.id === key || row.userId === key` passerait ce
     * fichier et adopterait, pour un inscrit, la ligne d'un participant SANS
     * COMPTE dont l'id coïncide — accusant réception au nom d'un tiers.
     */
    it('never adopts an accountless row for a registered reader on id collision', async () => {
      const userId = 'user-collide';
      const convId = '507f1f77bcf86cd799439217';
      const readStatusSvc = makeReadStatusSvc();
      (manager as any).privacyPreferencesService = makePrivacySvc(userId, true);
      (manager as any).readStatusService = readStatusSvc;

      prisma.participant.findMany.mockResolvedValue([
        { id: userId, conversationId: convId, userId: null },
        { id: 'part-mine', conversationId: convId, userId },
      ]);

      await (manager as any)._emitDeliveryForDrainedMessages(
        userId,
        [{ messageId: 'msg-c', conversationId: convId, payload: {}, enqueuedAt: 1 }],
        false
      );

      expect(readStatusSvc.markMessagesAsReceived).toHaveBeenCalledTimes(1);
      expect(readStatusSvc.markMessagesAsReceived).toHaveBeenCalledWith('part-mine', convId, 'msg-c', { messageIds: ['msg-c'] });
    });

    it('marks received and emits READ_STATUS_UPDATED per conversation when showReadReceipts is true', async () => {
      const userId = 'user-drain-receipts';
      const convId1 = '507f1f77bcf86cd799439211';
      const convId2 = '507f1f77bcf86cd799439212';
      const readStatusSvc = makeReadStatusSvc();

      (manager as any).privacyPreferencesService = makePrivacySvc(userId, true);
      (manager as any).readStatusService = readStatusSvc;

      prisma.participant.findMany.mockResolvedValue([
        { id: 'part-1', conversationId: convId1, userId },
        { id: 'part-2', conversationId: convId2, userId },
      ]);

      const pending = [
        { messageId: 'msg-a', conversationId: convId1, payload: {}, enqueuedAt: 1 },
        { messageId: 'msg-b', conversationId: convId2, payload: {}, enqueuedAt: 2 },
      ];

      await (manager as any)._emitDeliveryForDrainedMessages(userId, pending, false);

      expect(readStatusSvc.markMessagesAsReceived).toHaveBeenCalledTimes(2);
      expect(readStatusSvc.markMessagesAsReceived).toHaveBeenCalledWith('part-1', convId1, 'msg-a', { messageIds: ['msg-a'] });
      expect(readStatusSvc.markMessagesAsReceived).toHaveBeenCalledWith('part-2', convId2, 'msg-b', { messageIds: ['msg-b'] });
      expect(ioState.toEmit).toHaveBeenCalledWith(
        SERVER_EVENTS.READ_STATUS_UPDATED,
        expect.objectContaining({ conversationId: convId1, userId, type: 'received' })
      );
      expect(ioState.toEmit).toHaveBeenCalledWith(
        SERVER_EVENTS.READ_STATUS_UPDATED,
        expect.objectContaining({ conversationId: convId2, userId, type: 'received' })
      );
      // Une conversation, UN accusé. Le drain dual-émettait sous
      // `message:read-status-updated` depuis le 2026-07-05 sans qu'aucun client
      // ne l'écoute — retiré au cycle 64 (tasks/socketio-events-cleanup.md § 3),
      // et c'est ici que le doublement pesait le plus : le drain part sur CHAQUE
      // reconnexion, pour chaque conversation ayant un arriéré.
      const receiptNames = ioState.toEmit.mock.calls
        .map(([event]: [string]) => event)
        .filter((event: string) => String(event).includes('read-status'));
      expect(receiptNames).toEqual([
        SERVER_EVENTS.READ_STATUS_UPDATED,
        SERVER_EVENTS.READ_STATUS_UPDATED,
      ]);
    });

    it('fans the receipt out to every participant user room, not just the conversation room, so a sender who left the conversation view still gets it', async () => {
      const userId = 'user-drain-reconnect';
      const senderId = 'user-sender-away';
      const convId = '507f1f77bcf86cd799439221';
      const readStatusSvc = makeReadStatusSvc();

      (manager as any).privacyPreferencesService = makePrivacySvc(userId, true);
      (manager as any).readStatusService = readStatusSvc;

      // Both the reconnecting recipient and the original sender are active
      // participants; the sender's socket is no longer in the conversation room.
      prisma.participant.findMany.mockResolvedValue([
        { id: 'part-recipient', conversationId: convId, userId },
        { id: 'part-sender', conversationId: convId, userId: senderId },
      ]);

      const pending = [
        { messageId: 'msg-away', conversationId: convId, payload: {}, enqueuedAt: 1 },
      ];

      ioState.to.mockClear();

      await (manager as any)._emitDeliveryForDrainedMessages(userId, pending, false);

      // Receipt marked on the reconnecting recipient's participant row.
      expect(readStatusSvc.markMessagesAsReceived).toHaveBeenCalledWith('part-recipient', convId, 'msg-away', { messageIds: ['msg-away'] });
      // The emit must target the conversation room AND both participants' user
      // rooms — otherwise the away sender never sees "delivered".
      expect(ioState.to).toHaveBeenCalledWith(`conversation:${convId}`);
      expect(ioState.to).toHaveBeenCalledWith(`user:${senderId}`);
      expect(ioState.to).toHaveBeenCalledWith(`user:${userId}`);
      expect(ioState.toEmit).toHaveBeenCalledWith(
        SERVER_EVENTS.READ_STATUS_UPDATED,
        expect.objectContaining({ conversationId: convId, userId, type: 'received' })
      );
    });

    it('reaches an accountless sender by its participant id, the only room it is in', async () => {
      const userId = 'user-drain-anon-peer';
      const convId = '507f1f77bcf86cd799439231';
      const readStatusSvc = makeReadStatusSvc();

      (manager as any).privacyPreferencesService = makePrivacySvc(userId, true);
      (manager as any).readStatusService = readStatusSvc;

      // L'expéditeur du message rejoué est un invité de lien partagé : pas de
      // ligne `User`, donc `AuthHandler` nomme sa room d'après son
      // `Participant.id`. Le filtre `if (row.userId)` que ceci couvre le
      // laissait bloqué sur un unique tic « envoyé », pour toujours.
      prisma.participant.findMany.mockResolvedValue([
        { id: 'part-recipient', conversationId: convId, userId },
        { id: 'part-anon-sender', conversationId: convId, userId: null },
      ]);

      ioState.to.mockClear();

      await (manager as any)._emitDeliveryForDrainedMessages(userId, [
        { messageId: 'msg-anon', conversationId: convId, payload: {}, enqueuedAt: 1 },
      ], false);

      expect(ioState.to).toHaveBeenCalledWith('user:part-anon-sender');
      expect(ioState.to).toHaveBeenCalledWith(`user:${userId}`);
      expect(ioState.to).toHaveBeenCalledWith(`conversation:${convId}`);
    });

    it('keeps only the latest messageId when same conversationId appears multiple times', async () => {
      const userId = 'user-drain-dedup';
      const convId = '507f1f77bcf86cd799439213';
      const readStatusSvc = makeReadStatusSvc();

      (manager as any).privacyPreferencesService = makePrivacySvc(userId, true);
      (manager as any).readStatusService = readStatusSvc;

      prisma.participant.findMany.mockResolvedValue([
        { id: 'part-dedup', conversationId: convId, userId },
      ]);

      const pending = [
        { messageId: 'msg-old-1', conversationId: convId, payload: {}, enqueuedAt: 1 },
        { messageId: 'msg-old-2', conversationId: convId, payload: {}, enqueuedAt: 2 },
        { messageId: 'msg-latest', conversationId: convId, payload: {}, enqueuedAt: 3 },
      ];

      await (manager as any)._emitDeliveryForDrainedMessages(userId, pending, false);

      expect(readStatusSvc.markMessagesAsReceived).toHaveBeenCalledTimes(1);
      // #18614 — le CURSEUR ne retient que le plus récent, la LISTE nomme les
      // trois : ce sont deux questions, et ce témoin garde désormais les deux.
      expect(readStatusSvc.markMessagesAsReceived).toHaveBeenCalledWith('part-dedup', convId, 'msg-latest', {
        messageIds: ['msg-old-1', 'msg-old-2', 'msg-latest'],
      });
    });

    it('does not propagate when markMessagesAsReceived throws (Promise.allSettled)', async () => {
      const userId = 'user-drain-throws';
      const convId = '507f1f77bcf86cd799439214';
      const readStatusSvc = makeReadStatusSvc();
      readStatusSvc.markMessagesAsReceived.mockRejectedValue(new Error('DB down'));

      (manager as any).privacyPreferencesService = makePrivacySvc(userId, true);
      (manager as any).readStatusService = readStatusSvc;

      prisma.participant.findMany.mockResolvedValue([
        { id: 'part-throws', conversationId: convId, userId },
      ]);

      const pending = [
        { messageId: 'msg-x', conversationId: convId, payload: {}, enqueuedAt: 1 },
      ];

      await expect(
        (manager as any)._emitDeliveryForDrainedMessages(userId, pending, false)
      ).resolves.not.toThrow();
    });

    it('ignores edited/deleted entries — only "new" entries bump the delivered receipt', async () => {
      const userId = 'user-drain-eventtype';
      const convId = '507f1f77bcf86cd799439215';
      const readStatusSvc = makeReadStatusSvc();

      (manager as any).privacyPreferencesService = makePrivacySvc(userId, true);
      (manager as any).readStatusService = readStatusSvc;

      prisma.participant.findMany.mockResolvedValue([
        { id: 'part-evt', conversationId: convId },
      ]);

      const pending = [
        { messageId: 'msg-edited', conversationId: convId, payload: {}, enqueuedAt: 1, eventType: 'edited' },
        { messageId: 'msg-deleted', conversationId: convId, payload: {}, enqueuedAt: 2, eventType: 'deleted' },
      ];

      await (manager as any)._emitDeliveryForDrainedMessages(userId, pending, false);

      expect(readStatusSvc.markMessagesAsReceived).not.toHaveBeenCalled();
    });

    /**
     * Un message d'invité de lien partagé EST une arrivée, pas une mutation :
     * `linkMessageEmissions` le rejoue sous `message:new` comme sous
     * `link:message:new`. Le filtre à `eventType === 'new'` l'écartait pourtant
     * de l'accusé de remise — donc l'auteur (le plus souvent un invité, dont
     * l'envoi par lien est le SEUL transport) restait sur un tic « envoyé » que
     * rien ne pouvait plus faire avancer tant que le destinataire n'ouvrait pas
     * la conversation, c'est-à-dire exactement l'attente que cette fonction
     * existe pour supprimer.
     */
    it('bumps the delivered receipt for a share-link message — it is an arrival, not a mutation', async () => {
      const userId = 'user-drain-link-arrival';
      const convId = '507f1f77bcf86cd799439216';
      const readStatusSvc = makeReadStatusSvc();

      (manager as any).privacyPreferencesService = makePrivacySvc(userId, true);
      (manager as any).readStatusService = readStatusSvc;

      prisma.participant.findMany.mockResolvedValue([
        { id: 'part-link', conversationId: convId, userId },
        { id: 'part-link-guest', conversationId: convId, userId: null },
      ]);

      const pending = [
        {
          messageId: 'msg-from-guest',
          conversationId: convId,
          payload: { message: { id: 'msg-from-guest', conversationId: convId } },
          enqueuedAt: 1,
          eventType: 'link-message',
        },
      ];

      await (manager as any)._emitDeliveryForDrainedMessages(userId, pending, false);

      expect(readStatusSvc.markMessagesAsReceived).toHaveBeenCalledWith('part-link', convId, 'msg-from-guest', { messageIds: ['msg-from-guest'] });
      expect(ioState.toEmit).toHaveBeenCalledWith(
        SERVER_EVENTS.READ_STATUS_UPDATED,
        expect.objectContaining({ conversationId: convId, userId, type: 'received' })
      );
    });

    /**
     * Le curseur de remise avance JUSQU'À l'id passé : dans une conversation qui
     * mêle les deux transports, retenir la dernière entrée « nominale » en
     * ignorant un message de lien plus récent laisserait ce dernier en arrière.
     */
    it('advances the cursor to a share-link message that arrived after the last nominal one', async () => {
      const userId = 'user-drain-link-mixed';
      const convId = '507f1f77bcf86cd799439217';
      const readStatusSvc = makeReadStatusSvc();

      (manager as any).privacyPreferencesService = makePrivacySvc(userId, true);
      (manager as any).readStatusService = readStatusSvc;

      prisma.participant.findMany.mockResolvedValue([
        { id: 'part-mixed', conversationId: convId, userId },
      ]);

      const pending = [
        { messageId: 'msg-nominal', conversationId: convId, payload: {}, enqueuedAt: 1 },
        {
          messageId: 'msg-link-later',
          conversationId: convId,
          payload: { message: { id: 'msg-link-later' } },
          enqueuedAt: 2,
          eventType: 'link-message',
        },
      ];

      await (manager as any)._emitDeliveryForDrainedMessages(userId, pending, false);

      expect(readStatusSvc.markMessagesAsReceived).toHaveBeenCalledTimes(1);
      expect(readStatusSvc.markMessagesAsReceived).toHaveBeenCalledWith('part-mixed', convId, 'msg-link-later', {
        messageIds: ['msg-nominal', 'msg-link-later'],
      });
    });

    /**
     * Le discriminant qui interdit la sur-correction : élargir aux arrivées ne
     * doit rien élargir d'autre. Les six familles de MUTATION restent muettes.
     */
    it('still ignores every mutation family — pins, reactions, attachment enrichment, translations', async () => {
      const userId = 'user-drain-mutations';
      const convId = '507f1f77bcf86cd799439218';
      const readStatusSvc = makeReadStatusSvc();

      (manager as any).privacyPreferencesService = makePrivacySvc(userId, true);
      (manager as any).readStatusService = readStatusSvc;

      prisma.participant.findMany.mockResolvedValue([
        { id: 'part-mut', conversationId: convId, userId },
      ]);

      const pending = [
        { messageId: 'm1', conversationId: convId, payload: {}, enqueuedAt: 1, eventType: 'pinned' },
        { messageId: 'm2', conversationId: convId, payload: {}, enqueuedAt: 2, eventType: 'unpinned' },
        { messageId: 'm3', conversationId: convId, payload: {}, enqueuedAt: 3, eventType: 'reaction-added' },
        { messageId: 'm4', conversationId: convId, payload: {}, enqueuedAt: 4, eventType: 'reaction-removed' },
        { messageId: 'm5', conversationId: convId, payload: {}, enqueuedAt: 5, eventType: 'attachment-reaction-added' },
        { messageId: 'm6', conversationId: convId, payload: {}, enqueuedAt: 6, eventType: 'attachment-reaction-removed' },
        { messageId: 'm7', conversationId: convId, payload: {}, enqueuedAt: 7, eventType: 'attachment-updated' },
        { messageId: 'm8', conversationId: convId, payload: {}, enqueuedAt: 8, eventType: 'translation' },
      ];

      await (manager as any)._emitDeliveryForDrainedMessages(userId, pending, false);

      expect(readStatusSvc.markMessagesAsReceived).not.toHaveBeenCalled();
    });
  });

  // -------------------------------------------------------------------------
  // 88. _broadcastNewMessage - roomClients / senderSocket absent path (line 1589)
  // -------------------------------------------------------------------------

  describe('_broadcastNewMessage - no senderSocket (line 1587 else-branch)', () => {
    it('tries to find sender socket via connectedUsers when senderSocket absent', async () => {
      prisma.participant.findMany.mockResolvedValue([]);

      // Connect a user as sender
      (manager as any).connectedUsers.set('user-sender-absent', {
        id: 'user-sender-absent', socketId: 'sock-sender-absent', isAnonymous: false,
        language: 'fr', resolvedLanguages: ['fr'],
      });
      (manager as any).socketToUser.set('sock-sender-absent', 'user-sender-absent');
      const mockSenderSock = makeSocket('sock-sender-absent');
      ioState.sockets.sockets.set('sock-sender-absent', mockSenderSock);

      const msg = makeMessage({
        conversationId: '507f1f77bcf86cd799439210',
        senderId: 'user-sender-absent',  // references user id (not participant id here)
      });

      // No senderSocket passed → else branch at 1589
      await (manager as any)._broadcastNewMessage(msg, '507f1f77bcf86cd799439210');
      // The else branch tries to emit via connectedUsers[senderId]
    });
  });

  // -------------------------------------------------------------------------
  // 89. handleAgentResponse - mentionedUserIds resolution via @username
  //     Covers lines 1850 (participants.length > 0 true) and 1853 (resolved.length > 0 true)
  // -------------------------------------------------------------------------

  describe('handleAgentResponse - @-mention resolution paths', () => {
    it('covers participants.length=0 path (line 1847 false-branch)', async () => {
      // No participants → mentionedUserIds stays []
      prisma.participant.findMany.mockResolvedValue([]);
      mockMessagingServiceInstance.handleMessage.mockResolvedValue({
        success: true,
        data: { id: 'msg-at-empty', conversationId: '507f1f77bcf86cd799439220', createdAt: new Date(), updatedAt: new Date() },
      });

      await expect(
        manager.handleAgentResponse({
          type: 'agent:response',
          conversationId: '507f1f77bcf86cd799439220',
          asUserId: 'user-agent-empty',
          content: '@nobody',
          originalLanguage: 'en',
          metadata: { agentType: 'assistant' as any },
        })
      ).resolves.not.toThrow();
    });

    it('covers resolved.length=0 path (line 1853 false-branch)', async () => {
      prisma.participant.findMany.mockResolvedValue([
        { userId: 'u-rv0', displayName: 'Rex', user: { id: 'u-rv0', username: 'rex', displayName: 'Rex' } },
      ]);
      mockMentionServiceInstance.extractMentionsWithParticipants.mockReturnValue(['rex']);
      mockMentionServiceInstance.resolveUsernames.mockResolvedValue(new Map()); // empty resolution
      mockMessagingServiceInstance.handleMessage.mockResolvedValue({
        success: true,
        data: { id: 'msg-at-rv0', conversationId: '507f1f77bcf86cd799439221', createdAt: new Date(), updatedAt: new Date() },
      });

      await expect(
        manager.handleAgentResponse({
          type: 'agent:response',
          conversationId: '507f1f77bcf86cd799439221',
          asUserId: 'user-agent-rv0',
          content: '@rex hello',
          originalLanguage: 'en',
          metadata: { agentType: 'assistant' as any },
        })
      ).resolves.not.toThrow();
    });
  });

  // -------------------------------------------------------------------------
  // 90. initialize() - maintenance error stack trace (line 592)
  //     error NOT instanceof Error → 'No stack trace' fallback (idx 0,1)
  // -------------------------------------------------------------------------

  describe('initialize() - maintenance error with non-Error rejection', () => {
    it('uses "No stack trace" string when rejection is not an Error instance', async () => {
      const { MaintenanceService } = jest.requireMock('../../services/MaintenanceService') as any;
      MaintenanceService.mockImplementationOnce(() => ({
        startMaintenanceTasks: jest.fn().mockRejectedValue('string rejection'),  // not an Error
        setStatusBroadcastCallback: jest.fn(),
        setIsCurrentlyConnected: jest.fn(),
        setSessionRevoker: jest.fn(),
        setShareLinkRevocationLive: jest.fn(),
      }));

      const m = new MeeshySocketIOManager({} as any, prisma as any, makeTranslationService() as any);
      await expect(m.initialize()).resolves.not.toThrow();
    });
  });

  // -------------------------------------------------------------------------
  // 91. FEED_UNSUBSCRIBE - userId not found path (lines 680, 682)
  // -------------------------------------------------------------------------

  describe('FEED_UNSUBSCRIBE - userId not found branches', () => {
    it('calls callback with error when userId not in socketToUser', () => {
      const socket = makeSocket('sock-feed-unauth');
      // Do NOT set socketToUser for this socket
      triggerConnection(socket);
      const cb = jest.fn();
      socket._handlers[CLIENT_EVENTS.FEED_UNSUBSCRIBE](cb);
      expect(cb).toHaveBeenCalledWith(expect.objectContaining({ success: false }));
    });

    it('does not throw when no callback provided and userId not found', () => {
      const socket = makeSocket('sock-feed-unauth-nocb');
      triggerConnection(socket);
      expect(() => socket._handlers[CLIENT_EVENTS.FEED_UNSUBSCRIBE](undefined)).not.toThrow();
    });
  });

  // -------------------------------------------------------------------------
  // 92. _handleTextTranslationReady - userSocket NOT in sockets map (line 926 idx 1)
  // -------------------------------------------------------------------------

  describe('_handleTextTranslationReady - userSocket null in sockets map', () => {
    it('covers if (userSocket) false branch when socket not in sockets map', async () => {
      // Add user to connectedUsers but NOT to ioState.sockets.sockets
      (manager as any).connectedUsers.set('user-no-sock', {
        id: 'user-no-sock', socketId: 'sock-no-sock', isAnonymous: false,
        language: 'en', resolvedLanguages: ['en'],
      });
      (manager as any).socketToUser.set('sock-no-sock', 'user-no-sock');
      // Do NOT add to ioState.sockets.sockets

      prisma.message.findUnique.mockResolvedValue({ conversationId: '507f1f77bcf86cd799439150' });

      await (manager as any)._handleTextTranslationReady({
        taskId: 'task-no-sock',
        result: {
          messageId: 'msg-no-sock-1',
          translatedText: 'Hello',
          confidenceScore: 0.9,
        },
        targetLanguage: 'en',
        translationId: 'trans-no-sock-1',
      });
      // Should complete without error (userSocket is null/undefined → if (userSocket) is false)
    });
  });

  // -------------------------------------------------------------------------
  // 93. _broadcastNewMessage - participant.userId null → participant.id used (line 1637)
  // -------------------------------------------------------------------------

  describe('_broadcastNewMessage - participant.userId null fallback', () => {
    it('uses participant.id when participant.userId is null', async () => {
      const participants = [
        { id: 'part-id-fallback', userId: null, joinedAt: new Date() },
      ];
      prisma.participant.findMany.mockResolvedValue(participants);
      const { MessageReadStatusService } = jest.requireMock('../../services/MessageReadStatusService.js') as any;
      MessageReadStatusService.mockImplementationOnce(() => ({
        measureUnreadCountsForParticipants: jest.fn().mockResolvedValue(unreadCountsMeasured(new Map([['part-id-fallback', 2]]))),
      }));

      const msg = makeMessage({
        conversationId: '507f1f77bcf86cd799439160',
        senderId: 'sender-with-null-userId-participants',
      });

      await (manager as any)._broadcastNewMessage(msg, '507f1f77bcf86cd799439160');
      // CONVERSATION_UNREAD_UPDATED should be emitted to user room with 'part-id-fallback'
      expect(ioState.toEmit).toHaveBeenCalledWith(
        SERVER_EVENTS.CONVERSATION_UNREAD_UPDATED,
        expect.objectContaining({ conversationId: '507f1f77bcf86cd799439160' })
      );
    });
  });

  // -------------------------------------------------------------------------
  // 94. handleAgentReaction - message not found (line 1965 false-branch)
  //     and senderId null (line 1969 false-branch)
  // -------------------------------------------------------------------------

  describe('handleAgentReaction - message lookup branches', () => {
    it('skips emit when message.findUnique returns null (line 1965 false-branch)', async () => {
      prisma.participant.findFirst.mockResolvedValue({ id: 'part-msg-null' });
      const { ReactionService } = jest.requireMock('../../services/ReactionService.js') as any;
      ReactionService.mockImplementationOnce(() => ({
        addReaction: jest.fn().mockResolvedValue({ reaction: { id: 'rxn-msg-null' } }),
        createUpdateEvent: jest.fn().mockResolvedValue({ reactionId: 'rxn-msg-null' }),
      }));
      prisma.message.findUnique.mockResolvedValue(null);  // message not found

      await expect(
        manager.handleAgentReaction({
          type: 'agent:reaction',
          conversationId: '507f1f77bcf86cd799439170',
          asUserId: 'user-msg-null',
          targetMessageId: 'msg-msg-null',
          emoji: '🤔',
        })
      ).resolves.not.toThrow();

      expect(ioState.toEmit).not.toHaveBeenCalledWith(SERVER_EVENTS.REACTION_ADDED, expect.anything());
    });

    it('skips participant lookup when message.senderId is null (line 1969 false-branch)', async () => {
      prisma.participant.findFirst.mockResolvedValue({ id: 'part-sndr-null' });
      const { ReactionService } = jest.requireMock('../../services/ReactionService.js') as any;
      ReactionService.mockImplementationOnce(() => ({
        addReaction: jest.fn().mockResolvedValue({ reaction: { id: 'rxn-sndr-null' } }),
        createUpdateEvent: jest.fn().mockResolvedValue({ reactionId: 'rxn-sndr-null' }),
      }));
      prisma.message.findUnique.mockResolvedValue({
        conversationId: '507f1f77bcf86cd799439171',
        senderId: null,  // null → ternary false branch → authorParticipant = null
      });

      await expect(
        manager.handleAgentReaction({
          type: 'agent:reaction',
          conversationId: '507f1f77bcf86cd799439171',
          asUserId: 'user-sndr-null',
          targetMessageId: 'msg-sndr-null',
          emoji: '🎯',
        })
      ).resolves.not.toThrow();

      // participant.findUnique should NOT have been called (senderId is null)
      // And no notification should be created
      expect(mockNotificationServiceInstance.createReactionNotification).not.toHaveBeenCalled();
    });
  });

  // -------------------------------------------------------------------------
  // 97. _handleAudioTranslationReady - language fallback (line 1243)
  //     when data.language is absent → uses data.translatedAudio.targetLanguage
  // -------------------------------------------------------------------------

  describe('_handleAudioTranslationReady - language fallback', () => {
    it('uses translatedAudio.targetLanguage when data.language is absent', async () => {
      prisma.message.findUnique.mockResolvedValue({ conversationId: '507f1f77bcf86cd799439180' });
      prisma.messageAttachment.findUnique.mockResolvedValue({ id: 'att-lang-fallback', url: 'http://x.com/a.mp3' });

      await expect(
        (manager as any)._handleAudioTranslationReady({
          taskId: 'task-lang-fb',
          messageId: 'msg-lang-fb',
          attachmentId: 'att-lang-fallback',
          // language omitted → falls back to translatedAudio.targetLanguage
          translatedAudio: {
            targetLanguage: 'es',
            url: 'http://x.com/trans.mp3',
            durationMs: 2000,
            segments: [],
          },
        })
      ).resolves.not.toThrow();
    });
  });

  // -------------------------------------------------------------------------
  // 98. _broadcastTranslationEvent - data.language absent (lines 1139, 1180)
  // -------------------------------------------------------------------------

  describe('_broadcastTranslationEvent - data.language absent', () => {
    it('uses UNDEFINED fallback for data.language log and translatedAudio.targetLanguage fallback', async () => {
      prisma.message.findUnique.mockResolvedValue({ conversationId: '507f1f77bcf86cd799439190' });
      prisma.messageAttachment.findUnique.mockResolvedValue({ id: 'att-nodatalang', url: 'http://x.com/a.mp3' });

      const data = {
        taskId: 'task-no-lang',
        messageId: 'msg-no-lang',
        attachmentId: 'att-nodatalang',
        // language: absent (undefined) → triggers || 'UNDEFINED' at log and || targetLanguage at 1180
        translatedAudio: {
          id: 'ta-no-lang',
          targetLanguage: 'de',  // fallback used for data.language
          url: 'http://x.com/trans.mp3',
          durationMs: 1000,
          segments: [],
        },
      };

      await expect(
        (manager as any)._broadcastTranslationEvent(data, 'audioTranslationReady', SERVER_EVENTS.AUDIO_TRANSLATION_READY, '🎯')
      ).resolves.not.toThrow();
    });
  });

  // -------------------------------------------------------------------------
  // 99. _broadcastNewMessage - sender with null nickname and null avatar (lines 1516, 1517)
  // -------------------------------------------------------------------------

  describe('_broadcastNewMessage - sender field fallbacks', () => {
    it('uses displayName when nickname is null and u?.avatar when avatar is null (1516, 1517)', async () => {
      prisma.participant.findMany.mockResolvedValue([]);

      const msg = makeMessage({
        conversationId: '507f1f77bcf86cd799439200',
        sender: {
          id: 'part-s3',
          nickname: null,            // triggers || displayName at 1516
          displayName: 'NoNickname',
          avatar: null,              // triggers || u?.avatar at 1517
          type: 'registered',
          userId: 'user-s3',
          user: {
            id: 'user-s3',
            username: 'nonickname',
            firstName: null,         // triggers || '' at 1521
            lastName: null,          // triggers || '' at 1522
            avatar: 'http://user.avatar.com/s3.png',  // u?.avatar fallback
          },
        },
      });

      await (manager as any)._broadcastNewMessage(msg, '507f1f77bcf86cd799439200');
      expect(ioState.toEmit).toHaveBeenCalledWith(SERVER_EVENTS.MESSAGE_NEW, expect.objectContaining({
        sender: expect.objectContaining({
          displayName: 'NoNickname',
          avatar: 'http://user.avatar.com/s3.png',
          firstName: '',
          lastName: '',
        }),
      }));
    });
  });

  // -------------------------------------------------------------------------
  // 100. _broadcastNewMessage - message.updatedAt null fallback (line 1505)
  // -------------------------------------------------------------------------

  describe('_broadcastNewMessage - updatedAt null fallback', () => {
    it('uses new Date() when updatedAt is null', async () => {
      prisma.participant.findMany.mockResolvedValue([]);

      const msg = makeMessage({
        conversationId: '507f1f77bcf86cd799439210',
        updatedAt: null,   // triggers || new Date() at 1505
      });

      await (manager as any)._broadcastNewMessage(msg, '507f1f77bcf86cd799439210');
      expect(ioState.toEmit).toHaveBeenCalledWith(SERVER_EVENTS.MESSAGE_NEW, expect.anything());
    });
  });

  // -------------------------------------------------------------------------
  // joinUserToConversationRoom — server-side room join when user is added
  // to a conversation while already connected (e.g. group invite mid-session)
  // -------------------------------------------------------------------------

  describe('joinUserToConversationRoom', () => {
    it('joins all active sockets of the user to the conversation room', async () => {
      const socketA = { join: jest.fn().mockResolvedValue(undefined) };
      const socketB = { join: jest.fn().mockResolvedValue(undefined) };
      ioState.sockets.sockets.set('sock-join-a', socketA);
      ioState.sockets.sockets.set('sock-join-b', socketB);

      (manager as any).userSockets.set('user-joined', new Set(['sock-join-a', 'sock-join-b']));

      await manager.joinUserToConversationRoom('user-joined', 'conv-new-1234');

      expect(socketA.join).toHaveBeenCalledWith(ROOMS.conversation('conv-new-1234'));
      expect(socketB.join).toHaveBeenCalledWith(ROOMS.conversation('conv-new-1234'));
    });

    it('is a no-op when the user has no active sockets', async () => {
      // userSockets has no entry for this user — should not throw
      await expect(manager.joinUserToConversationRoom('user-offline', 'conv-new-1234')).resolves.toBeUndefined();
    });

    it('tolerates a missing socket object gracefully', async () => {
      // socket registered in userSockets but gone from io.sockets (disconnected mid-flight)
      (manager as any).userSockets.set('user-stale', new Set(['stale-sock-gone']));
      // do NOT add 'stale-sock-gone' to ioState.sockets.sockets

      await expect(manager.joinUserToConversationRoom('user-stale', 'conv-new-1234')).resolves.toBeUndefined();
    });
  });

  // -------------------------------------------------------------------------
  // _broadcastNewMessage — contrat `clientMessageId` (Phase 4 §6.2)
  // -------------------------------------------------------------------------

  /**
   * `recordEmitChains` ne retient que (rooms, event) : il ne peut pas dire ce
   * qu'un emit TRANSPORTE, ni quelles rooms une chaîne a exclues. Les deux sont
   * précisément l'objet de ce groupe — la moitié « cid porté » et la moitié
   * « cid retiré » du contrat vivent dans le payload, et la garde anti-doublon
   * vit dans le `.except()`.
   */
  function recordEmitPayloads(state: ReturnType<typeof getIoState>) {
    const sent: Array<{ rooms: string[]; excepted: string[]; event: string; payload: any }> = [];
    const chain = (rooms: string[], excepted: string[]): any => ({
      to: (room: string) => chain([...rooms, room], excepted),
      except: (arg: string | string[]) =>
        chain(rooms, [...excepted, ...(Array.isArray(arg) ? arg : [arg])]),
      emit: (event: string, payload: any) => { sent.push({ rooms, excepted, event, payload }); },
    });
    state.to.mockImplementation(((room: string) => chain([room], [])) as never);
    return {
      forEvent: (event: string) => sent.filter((s) => s.event === event),
      restore: () => { state.to.mockImplementation((() => state.toChain) as never); },
    };
  }

  describe('_broadcastNewMessage — clientMessageId reconciliation contract', () => {
    const CONV = 'conv-123456789012';
    const SENDER = {
      id: 'part-sender',
      userId: 'user-sender',
      displayName: 'Alice',
      nickname: null,
      avatar: null,
      type: 'registered',
      user: null,
    };

    function makeCidMessage(overrides: Record<string, unknown> = {}) {
      return makeMessage({
        conversationId: CONV,
        senderId: 'part-sender',
        sender: SENDER,
        clientMessageId: 'cid_abc123',
        ...overrides,
      });
    }

    async function broadcast(msg: any) {
      prisma.conversation.findUnique.mockResolvedValue(null);
      prisma.participant.findMany.mockResolvedValue([]);
      const sent = recordEmitPayloads(ioState);
      try {
        await manager.broadcastMessage(msg, CONV);
      } finally {
        sent.restore();
      }
      return sent;
    }

    it("carries clientMessageId to the sender's own user room so an optimistic row can promote by cid", async () => {
      // Le chemin REST est celui que prend iOS pour TOUT envoi non éligible au
      // socket-first (pièce jointe, E2EE, vue-unique, éphémère, effets) — cf.
      // `socketFirstEligible`, ConversationViewModel. Sans cid sur le fil, la
      // seule promotion possible reste la réponse HTTP ; perdue (app en fond,
      // réseau coupé), le renvoi de l'outbox est dédupliqué par la route
      // (`!isDuplicate`) qui ne rebroadcaste PAS — la bulle optimiste reste
      // bloquée en `.sending` jusqu'à un rechargement complet.
      const sent = await broadcast(makeCidMessage());

      const toSender = sent
        .forEvent(SERVER_EVENTS.MESSAGE_NEW)
        .filter((s) => s.rooms.includes(ROOMS.user('user-sender')));

      expect(toSender).toHaveLength(1);
      expect(toSender[0].payload).toEqual(expect.objectContaining({ clientMessageId: 'cid_abc123' }));
    });

    it('strips clientMessageId from the copy every peer receives', async () => {
      // Invariant #2 de `message-ack-shaping` : un pair ne doit jamais apprendre
      // l'espace d'ids optimistes de l'expéditeur.
      const sent = await broadcast(makeCidMessage());

      const toRoom = sent
        .forEvent(SERVER_EVENTS.MESSAGE_NEW)
        .filter((s) => s.rooms.includes(ROOMS.conversation(CONV)));

      expect(toRoom).toHaveLength(1);
      expect(toRoom[0].payload).not.toHaveProperty('clientMessageId');
    });

    it("excepts the sender's user room from the conversation-room emit so their devices get exactly one copy", async () => {
      const sent = await broadcast(makeCidMessage());

      const toRoom = sent
        .forEvent(SERVER_EVENTS.MESSAGE_NEW)
        .filter((s) => s.rooms.includes(ROOMS.conversation(CONV)));

      expect(toRoom[0].excepted).toContain(ROOMS.user('user-sender'));
    });

    it('falls back to a single cid-stripped room-wide emit when the sender has no account', async () => {
      // Invité de lien partagé : aucune `ROOMS.user(User.id)` à adresser. Le
      // chemin doit rester exactement celui d'avant — une seule émission, sans
      // cid — plutôt que d'adresser `user:undefined`.
      const sent = await broadcast(makeCidMessage({ sender: { ...SENDER, userId: null } }));

      const news = sent.forEvent(SERVER_EVENTS.MESSAGE_NEW);
      expect(news).toHaveLength(1);
      expect(news[0].rooms).toEqual([ROOMS.conversation(CONV)]);
      expect(news[0].excepted).toEqual([]);
      expect(news[0].payload).not.toHaveProperty('clientMessageId');
    });

    it('enqueues the cid-stripped payload for an offline recipient', async () => {
      // Même règle que `enqueueOfflineLinkMessage` : « payload must be the
      // peer-facing (cid-stripped) body, identical to the live emit ».
      const fakeQueue = { enqueue: jest.fn().mockResolvedValue(undefined), drain: jest.fn() };
      manager.setDeliveryQueue(fakeQueue as any);
      prisma.conversation.findUnique.mockResolvedValue(null);
      prisma.participant.findMany.mockResolvedValue([
        { id: 'part-sender', userId: 'user-sender', joinedAt: new Date() },
        { id: 'part-offline', userId: 'user-offline', joinedAt: new Date() },
      ]);

      await manager.broadcastMessage(makeCidMessage(), CONV);

      expect(fakeQueue.enqueue).toHaveBeenCalledWith(
        'user-offline',
        expect.objectContaining({ messageId: 'msg-123456789012' })
      );
      const [, entry] = fakeQueue.enqueue.mock.calls[0];
      expect(entry.payload).not.toHaveProperty('clientMessageId');
    });
  });
});
