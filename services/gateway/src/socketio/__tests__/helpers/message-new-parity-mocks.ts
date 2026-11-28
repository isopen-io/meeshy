/**
 * Doubles `jest.mock` de `message-new-producer-parity*.test.ts` — sortis des
 * fichiers hôtes pour ramener `message-new-producer-parity.test.ts` sous son
 * cliquet de taille après #3614 (issue #5263). Aucune logique de double n'a
 * changé : ce module ne fait que RECEVOIR, verbatim, les enregistrements
 * `jest.mock(...)` qui vivaient en tête des deux fichiers de témoins, avec
 * leurs chemins relatifs ajustés d'un niveau (`__tests__/helpers/` au lieu de
 * `__tests__/`).
 *
 * `jest.mock(modulePath, factory)` clé son registre sur le chemin RÉSOLU du
 * module, pas sur le fichier appelant — un mock enregistré ici intercepte donc
 * exactement les mêmes imports qu'un mock enregistré dans le fichier de test
 * lui-même, tant que chaque fichier hôte importe ce module (pour ses effets de
 * bord d'enregistrement) AVANT d'importer `MeeshySocketIOManager`. C'est le
 * même mécanisme que `setupFiles` de Jest, appliqué par import explicite.
 *
 * Chaque fichier de test a son propre registre de modules (Jest en instancie
 * un par fichier) : importer ce module dans deux fichiers de témoins distincts
 * enregistre les mocks séparément dans chacun, sans état partagé entre eux.
 *
 * `eslint-disable` : le harnais manipule des doubles `any`, comme l'hôte.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { jest } from '@jest/globals';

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
  const close = jest.fn();
  const sockets = {
    sockets: new Map<string, unknown>(),
    adapter: { rooms: new Map<string, Set<string>>() },
  };

  const state = { on, emit, to, toEmit, toChain, except, close, sockets, connectionHandler: null as any };
  on.mockImplementation((event: string, handler: unknown) => {
    if (event === 'connection') state.connectionHandler = handler as any;
  });

  return {
    Server: jest.fn().mockImplementation(() => ({
      on: (...a: unknown[]) => (state.on as any)(...a),
      emit: (...a: unknown[]) => (state.emit as any)(...a),
      to: (...a: unknown[]) => (state.to as any)(...a),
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
jest.mock('../../../services/attachments', () => ({
  AttachmentService: jest.fn().mockImplementation(() => {
    mockAttachmentServiceInstance = { processAttachments: jest.fn().mockResolvedValue([]) };
    return mockAttachmentServiceInstance;
  }),
}));

// #7070 — le RÉEL, pas un moignon : les témoins de parité lisent désormais
// `attachmentSocketSelect` pour dériver la liste des clés attendues sur le
// fil (`Object.keys(attachmentSocketSelect)` moins `reactions`). Un stub
// `{ attachmentMediaSelect: {} }` rendait `attachmentSocketSelect` (déjà
// consommé par `MeeshySocketIOManager._broadcastAttachmentUpdated`, hors de
// la portée de ce fichier) `undefined` en silence — inoffensif tant que rien
// ne le lisait, ce qui a cessé d'être vrai ici. Pure donnée (des `{ champ:
// true }` Prisma), sans effet de bord : la déléguer au module réel ne change
// rien à l'isolation que ce fichier construit.
jest.mock('../../../services/attachments/attachmentIncludes', () =>
  jest.requireActual('../../../services/attachments/attachmentIncludes')
);

jest.mock('../../../services/EmailService', () => ({
  EmailService: jest.fn().mockImplementation(() => ({
    sendEmail: jest.fn().mockResolvedValue(undefined),
  })),
}));

let mockMaintenanceServiceInstance: any;
jest.mock('../../../services/MaintenanceService', () => ({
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
jest.mock('../../../services/StatusService', () => ({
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
jest.mock('../../../services/PrivacyPreferencesService', () => ({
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
// Double PROLONGÉ, jamais remplacé (cf. § « Un double PARTIEL d'un module perd
// en silence tout ce que le module GAGNE » du CLAUDE.md de la passerelle).
//
// Depuis #7093 ce module n'exporte plus QUE la classe : les fonctions PURES du
// masquage de protection (`protectedPreview`, `maskedAttachment`), que la
// composition de `message:new` appelle pour la citation, vivent dans
// `services/notifications/notification-preview.ts` — que cette aide ne double
// PAS, donc les vraies tournent. Le `requireActual` reste la discipline : il
// couvre d'avance tout ce que ce module réexporterait demain, et c'est
// exactement l'oubli qui, avant le découpage, rendait ces deux fonctions
// `undefined` — le broadcast levait, et les DEUX producteurs n'émettaient plus
// rien.
jest.mock('../../../services/notifications/NotificationService', () => ({
  ...(jest.requireActual('../../../services/notifications/NotificationService') as Record<string, unknown>),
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
const mockResolveMentionedUsers = jest.fn().mockResolvedValue([]);
jest.mock('../../../services/MentionService', () => ({
  MentionService: jest.fn().mockImplementation(() => {
    mockMentionServiceInstance = {
      extractMentionsWithParticipants: jest.fn().mockReturnValue([]),
      resolveUsernames: jest.fn().mockResolvedValue(new Map()),
    };
    return mockMentionServiceInstance;
  }),
  resolveUsernamesToIds: (...a: any[]) => mockResolveUsernamesToIds(...a),
  // `MessageHandler.broadcastNewMessage` importe AUSSI `resolveMentionedUsers`.
  // Un double PARTIEL le laisserait `undefined` : l'appel lèverait un TypeError
  // SYNCHRONE que le `try` du broadcast avale, et aucune charge utile ne serait
  // émise — le témoin verrait « le producteur socket n'émet rien » au lieu du
  // désaccord qu'il instruit (cf. CLAUDE.md § « un double PARTIEL »).
  resolveMentionedUsers: (...a: any[]) => mockResolveMentionedUsers(...a),
}));

let mockMessagingServiceInstance: any;
jest.mock('../../../services/MessagingService', () => ({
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
jest.mock('../../CallEventsHandler', () => ({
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

jest.mock('../../../services/CallService', () => ({
  ...(jest.requireActual('../../../services/CallService') as object),
  CallService: jest.fn().mockImplementation(() => ({})),
}));

let mockSocialEventsHandlerInstance: any;
jest.mock('../../handlers/SocialEventsHandler', () => ({
  SocialEventsHandler: jest.fn().mockImplementation(() => {
    mockSocialEventsHandlerInstance = {
      handleFeedSubscribe: jest.fn(),
      handleFeedUnsubscribe: jest.fn(),
    };
    return mockSocialEventsHandlerInstance;
  }),
}));

jest.mock('../../handlers/LocationHandler', () => ({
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
jest.mock('../../handlers/AuthHandler', () => ({
  AuthHandler: jest.fn().mockImplementation(() => {
    mockAuthHandlerInstance = {
      handleTokenAuthentication: jest.fn(),
      handleManualAuthentication: jest.fn().mockResolvedValue(undefined),
      handleHeartbeat: jest.fn().mockResolvedValue(undefined),
      handleEnginePong: jest.fn(),
      handleDisconnection: jest.fn().mockResolvedValue(undefined),
    };
    return mockAuthHandlerInstance;
  }),
}));

let mockStatusHandlerInstance: any;
jest.mock('../../handlers/StatusHandler', () => ({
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
jest.mock('../../handlers/ReactionHandler', () => ({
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
jest.mock('../../handlers/AttachmentReactionHandler', () => ({
  AttachmentReactionHandler: jest.fn().mockImplementation(() => {
    mockAttachmentReactionHandlerInstance = {
      handleAdd: jest.fn().mockResolvedValue(undefined),
      handleRemove: jest.fn().mockResolvedValue(undefined),
      setDeliveryQueue: jest.fn(),
    };
    return mockAttachmentReactionHandlerInstance;
  }),
}));

jest.mock('../../../services/AttachmentReactionService', () => ({
  AttachmentReactionService: jest.fn().mockImplementation(() => ({})),
}));

jest.mock('../../handlers/CommentReactionHandler', () => ({
  CommentReactionHandler: jest.fn().mockImplementation(() => ({
    handleAddReaction: jest.fn().mockResolvedValue(undefined),
    handleRemoveReaction: jest.fn().mockResolvedValue(undefined),
    handleRequestSync: jest.fn().mockResolvedValue(undefined),
  })),
}));

jest.mock('../../../services/CommentReactionService', () => ({
  CommentReactionService: jest.fn().mockImplementation(() => ({})),
}));

jest.mock('../../handlers/PostReactionHandler', () => ({
  PostReactionHandler: jest.fn().mockImplementation(() => ({
    handleJoinPost: jest.fn().mockResolvedValue(undefined),
    handleLeavePost: jest.fn().mockResolvedValue(undefined),
    handleAddReaction: jest.fn().mockResolvedValue(undefined),
    handleRemoveReaction: jest.fn().mockResolvedValue(undefined),
    handleRequestSync: jest.fn().mockResolvedValue(undefined),
  })),
}));

jest.mock('../../../services/PostReactionService', () => ({
  PostReactionService: jest.fn().mockImplementation(() => ({})),
}));

jest.mock('../../handlers/ConversationHandler', () => ({
  ConversationHandler: jest.fn().mockImplementation(() => ({
    handleConversationJoin: jest.fn().mockResolvedValue(undefined),
    handleConversationLeave: jest.fn().mockResolvedValue(undefined),
  })),
}));

jest.mock('../../handlers/AdminAgentHandler', () => ({
  AdminAgentHandler: jest.fn().mockImplementation(() => ({
    handleSubscribe: jest.fn().mockResolvedValue(undefined),
    handleUnsubscribe: jest.fn(),
  })),
}));

let mockAgentAdminRelayInstance: any;
jest.mock('../../AgentAdminRelay', () => ({
  AgentAdminRelay: jest.fn().mockImplementation(() => {
    mockAgentAdminRelayInstance = {
      start: jest.fn().mockResolvedValue(undefined),
      stop: jest.fn().mockResolvedValue(undefined),
    };
    return mockAgentAdminRelayInstance;
  }),
}));

jest.mock('../../../services/ReactionService.js', () => ({
  ReactionService: jest.fn().mockImplementation(() => ({
    addReaction: jest.fn().mockResolvedValue({ reaction: { id: 'reaction-1' } }),
    createUpdateEvent: jest.fn().mockResolvedValue({ reactionId: 'reaction-1' }),
  })),
}));

jest.mock('../../../services/MessageReadStatusService.js', () => ({
  MessageReadStatusService: jest.fn().mockImplementation(() => ({
    // #20825 — UNE ENTRÉE PAR CLÉ DEMANDÉE, comme le vrai service : son
    // contrat est « un compteur par plancher soumis, ou l'aveu qu'il n'a pas
    // été calculé ». Un `new Map()` VIDE n'est aucun des deux, et l'éventail le
    // lisait `?? 0` — un zéro FABRIQUÉ PAR LE DOUBLE. Depuis que l'absence vaut
    // ignorance, le double vide rend l'éventail muet, et deux témoins de
    // pastille tombaient : c'est le double qu'on corrige, pas le témoin.
    getUnreadCountsForParticipants: jest.fn(
      async (participants: ReadonlyArray<{ id: string }>) =>
        new Map(participants.map((p) => [p.id, 0]))
    ),
    getUnreadCountsForUser: jest.fn(
      async (_userId: string, conversationIds: readonly string[]) =>
        new Map(conversationIds.map((id) => [id, 0]))
    ),
    markMessagesAsReceived: jest.fn().mockResolvedValue(undefined),
    getLatestMessageSummary: jest.fn().mockResolvedValue({
      totalMembers: 2, deliveredCount: 1, readCount: 0,
    }),
  })),
}));

jest.mock('../../../services/PushNotificationService', () => ({
  PushNotificationService: jest.fn().mockImplementation(() => ({
    sendPushNotification: jest.fn().mockResolvedValue(undefined),
  })),
}));

jest.mock('../../../services/posts/PostAudioService', () => ({
  PostAudioService: {
    init: jest.fn(),
    shared: {
      handleTranscriptionReady: jest.fn().mockResolvedValue(undefined),
    },
  },
}));

jest.mock('../../../services/posts/PostTranslationService', () => ({
  PostTranslationService: {
    init: jest.fn(),
  },
}));

jest.mock('../../../services/posts/StoryTextObjectTranslationService', () => ({
  StoryTextObjectTranslationService: {
    init: jest.fn(),
    shared: {
      handleTranslationCompleted: jest.fn().mockResolvedValue(undefined),
    },
  },
}));

jest.mock('../../../services/ConversationStatsService', () => ({
  conversationStatsService: {
    updateOnNewMessage: jest.fn().mockResolvedValue(null),
  },
}));

jest.mock('../../emitAttachmentUpdated', () => ({
  emitAttachmentUpdated: jest.fn(),
}));

jest.mock('../../utils/message-payload-filter', () => ({
  // Keep the REAL `groupSocketsByLanguage` (which normalizes BCP-47 recipient
  // languages via the shared source of truth) so the manager's per-language
  // grouping is exercised against real normalization; only the pure trimming is
  // spied on so tests can assert exactly which languages were requested.
  ...(jest.requireActual('../../utils/message-payload-filter') as Record<string, unknown>),
  filterMessagePayloadForLanguages: jest.fn().mockImplementation((payload: unknown) => payload),
}));

jest.mock('../../utils/resolved-languages-refresh', () => ({
  applyResolvedLanguagesRefresh: jest.fn(),
}));

jest.mock('../../../utils/translation-transformer', () => ({
  transformTranslationsToArray: jest.fn().mockReturnValue([]),
}));

// **Un double PARTIEL ment par ce qu'il N'A PAS** (#19977). Celui-ci ne
// portait que `child()` : tout appelant du logger RACINE — `safeBroadcast`
// quand il n'a pas d'`onError`, et c'est sa branche de repli — y trouvait
// `enhancedLogger.error === undefined` et levait un `TypeError` **depuis
// l'intérieur de son propre `catch`**. L'enrobage best-effort se comportait
// donc, sous ce harnais SEUL, comme s'il n'existait pas : une émission qui
// lève emportait tout ce qui la suivait, y compris l'enfilage durable. Un
// témoin écrit pour prouver que la garde TIENT échouait pour une raison qui
// n'existe pas en production.
jest.mock('../../../utils/logger-enhanced', () => {
  const leaf = () => ({ info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() });
  return {
    enhancedLogger: { ...leaf(), child: jest.fn().mockReturnValue(leaf()) },
  };
});

/**
 * Lit l'état du double `socket.io` de CE fichier de test — chaque fichier hôte
 * a son propre registre de mocks, donc son propre `__state`.
 */
export function getIoState() {
  return (jest.requireMock('socket.io') as any).__state;
}
