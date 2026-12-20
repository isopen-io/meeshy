/**
 * @jest-environment node
 *
 * #21945 — LE REJEU REND SON JETON, sur les DEUX transports socket.
 *
 * Le débit des deux budgets d'envoi est posé deux crans au-dessus de la garde
 * d'idempotence : sur un rejeu au même `clientMessageId`, la ligne existe déjà,
 * le serveur n'écrit RIEN, et le jeton restait consommé.
 *
 * Ces témoins assertent sur le RENDU, jamais sur le câblage. « Le handler
 * appelle-t-il le module ? » est la question que `ack-exit-sweep` a déjà rendue
 * verte sur un défaut vivant : **appeler n'est pas PORTER**. On regarde donc ce
 * que `giveBack` REÇOIT — les deux clés et la fenêtre chargée.
 *
 * La règle elle-même (bornée par l'allocation, no-op sur fenêtre roulée, rendue
 * une seule fois) vit chez son unité :
 * `src/socketio/utils/__tests__/message-send-budget.test.ts`.
 *
 * Suite SÉPARÉE de `MessageHandler.test.ts`, qui est hors budget de taille
 * (#4531, 1 000 lignes) : on extrait, on n'ajoute pas.
 */
import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { Server as SocketIOServer, Socket } from 'socket.io';

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: {
    child: () => ({ info: () => undefined, warn: () => undefined, error: () => undefined, debug: () => undefined }),
    warn: () => undefined,
  },
  performanceLogger: { withTiming: (_name: unknown, fn: () => unknown) => fn() },
}));

jest.mock('../../utils/socket-helpers', () => ({
  getConnectedUser: (id: string, map: Map<string, { id: string }>) => {
    const user = map.get(id);
    return user ? { user, realUserId: user.id } : null;
  },
  extractJWTToken: () => undefined,
  extractSessionToken: () => undefined,
  normalizeConversationId: async (id: string) => id,
}));

jest.mock('../../../middleware/validation', () => ({
  validateSocketEvent: (_schema: unknown, data: unknown) => ({ success: true, data }),
}));

jest.mock('../../../config/message-limits', () => ({ ...(jest.requireActual('../../../config/message-limits') as object),
  validateMessageLength: () => ({ isValid: true }),
  MESSAGE_LIMITS: { MAX_MESSAGE_LENGTH: 5000 },
}));

/** La FENÊTRE que le débit charge — l'identité qu'un rendu doit retrouver. */
const WINDOW = 777;
const mockGiveBack = jest.fn(async () => undefined) as jest.Mock<any>;

// `requireActual` pour les CONSTANTES (§ « un double PARTIEL d'un module perd en
// silence tout ce que le module GAGNE ») : énumérer les budgets à la main
// laisserait `MESSAGE_SEND_REPLAY` à `undefined`, et le seul symptôme serait un
// rendu qui ne se produit JAMAIS — vert.
jest.mock('../../../utils/socket-rate-limiter', () => {
  const { limiterModuleDouble } = require('../../../__tests__/helpers/socket-rate-limiter-double');
  return limiterModuleDouble({
    actual: jest.requireActual('../../../utils/socket-rate-limiter'),
    probes: { allowed: async () => true, resetIn: () => ({ resetIn: 30000, resetTime: WINDOW }) },
    // Le rendu est ce que CETTE suite observe : la forme à la racine fournit un
    // `giveBack` no-op, qui SILENCERAIT l'espion. `instance` existe pour cela —
    // un port complet qui écrase un espion rend le témoin inerte sans rougir.
    instance: { giveBack: (...a: unknown[]) => mockGiveBack(...a) },
  });
});

jest.mock('../../../utils/blocking', () => ({ isBlockedBetween: async () => false }));

jest.mock('../../utils/participant-resolver', () => ({
  resolveParticipant: async () => ({ participantId: 'part0011223344556677889900' }),
}));

jest.mock('../../utils/message-payload-filter', () => ({
  groupSocketsByLanguage: () => [],
  filterMessagePayloadForLanguages: (payload: unknown) => payload,
}));

jest.mock('../../../services/CacheStore', () => ({
  getCacheStore: () => ({ get: async () => null, set: async () => undefined }),
}));

jest.mock('../../../services/MentionService', () => ({
  resolveMentionedUsers: async () => [],
  resolveUsernamesToIds: async () => [],
}));

jest.mock('../../../services/messaging/postReplySnapshot', () => ({
  buildPostReplyTo: () => null,
  postReplyToFromMetadata: () => null,
  POST_REPLY_SNAPSHOT_SELECT: { id: true },
}));

jest.mock('../../serializeAttachmentForSocket', () => ({
  serializeAttachmentForSocket: (attachment: unknown) => attachment,
  serializeMessageAttachmentsForSocket: (list: unknown) => (Array.isArray(list) ? list : []),
}));

jest.mock('../../../services/ConversationStatsService', () => ({
  conversationStatsService: { updateOnNewMessage: async () => undefined },
}));

jest.mock('../../../services/ConversationMessageStatsService', () => ({
  conversationMessageStatsService: { onNewMessage: async () => undefined },
}));

import { MessageHandler, type MessageHandlerDependencies } from '../MessageHandler';
import { SOCKET_RATE_LIMITS } from '../../../utils/socket-rate-limiter';

const CONVERSATION_ID = 'a1b2c3d4e5f6a1b2c3d4e5f6';
const USER_ID = 'user0011223344556677889900';
const PARTICIPANT_ID = 'part0011223344556677889900';
const ATTACHMENT_ID = 'a1b2c3d4e5f6a1b2c3d4e5f0';
const CID = 'cid_A';

const makeIO = (): SocketIOServer => {
  const room = { emit: () => true, to: () => room, except: () => room };
  return { to: () => room, sockets: { adapter: { rooms: new Map() } } } as unknown as SocketIOServer;
};

const makePrisma = (): PrismaClient => ({
  conversation: { findUnique: async () => null },
  participant: { findMany: async () => [], findFirst: async () => null },
  message: { findUnique: async () => null },
  user: { findMany: async () => [] },
  post: { findUnique: async () => null },
}) as unknown as PrismaClient;

const makeWorld = (response: Record<string, unknown>) => {
  const deps = {
    io: makeIO(),
    prisma: makePrisma(),
    messagingService: { handleMessage: async () => response },
    translationService: {},
    statusService: { updateLastSeen: () => undefined },
    notificationService: { createMessageNotification: async () => undefined },
    connectedUsers: new Map([[USER_ID, {
      id: USER_ID, socketId: 'socket-1', isAnonymous: false, language: 'fr',
      resolvedLanguages: ['fr'], userId: USER_ID, participantId: PARTICIPANT_ID,
    }]]),
    socketToUser: new Map([['socket-1', USER_ID]]),
    stats: { messages_processed: 0, errors: 0 },
    agentClient: { sendEvent: async () => undefined },
    attachmentService: {
      getAttachment: async () => ({ id: ATTACHMENT_ID, uploadedBy: USER_ID }),
      getAttachmentsByIds: async (ids: readonly string[]) => ids.map((id) => ({ id, uploadedBy: USER_ID })),
    },
    readStatusService: {
      measureUnreadCountsForParticipants: async () => new Map(),
      markMessagesAsReceived: async () => undefined,
      getLatestMessageSummary: async () => null,
    },
    privacyPreferencesService: { readersWithholdingTrace: async () => new Set<string>(), shouldShowReadReceipts: async () => true, getPreferencesForUsers: async () => new Map() },
  } as unknown as MessageHandlerDependencies;
  const socket = { id: 'socket-1', emit: () => true, broadcast: { to: () => ({ emit: () => true }) } } as unknown as Socket;
  return { handler: new MessageHandler(deps), socket };
};

const REPLAY = {
  success: true,
  data: { id: 'msg0011223344556677889900', conversationId: CONVERSATION_ID, isDuplicate: true },
};

const TEXT_PAYLOAD = { conversationId: CONVERSATION_ID, content: 'bonjour', clientMessageId: CID };
const ATTACHMENT_PAYLOAD = { ...TEXT_PAYLOAD, attachmentIds: [ATTACHMENT_ID] };

describe('MessageHandler — le rendu du budget sur un rejeu (#21945)', () => {
  beforeEach(() => {
    mockGiveBack.mockClear();
  });

  it('un REJEU rend les jetons des DEUX seaux, chacun sous sa propre clé', async () => {
    const world = makeWorld(REPLAY);

    await world.handler.handleMessageSend(world.socket as never, TEXT_PAYLOAD as never, () => undefined);

    expect(mockGiveBack.mock.calls.map((c: any[]) => c[0])).toEqual([
      USER_ID,
      `${USER_ID}:${CONVERSATION_ID}`,
    ]);
    expect(mockGiveBack.mock.calls.map((c: any[]) => c[1])).toEqual([
      SOCKET_RATE_LIMITS.MESSAGE_SEND,
      SOCKET_RATE_LIMITS.MESSAGE_SEND_PER_CONVERSATION,
    ]);
  });

  it('la FENÊTRE chargée voyage avec le rendu', async () => {
    const world = makeWorld(REPLAY);

    await world.handler.handleMessageSend(world.socket as never, TEXT_PAYLOAD as never, () => undefined);

    // Sans elle, un jeton se rendrait dans une fenêtre qui ne l'a jamais compté.
    //
    // Le TROISIÈME argument est le DÉBIT entier depuis #21946, plus seulement
    // son numéro de fenêtre : un rendu doit savoir non seulement DANS QUELLE
    // fenêtre il crédite, mais si le magasin PARTAGÉ a compté ce jeton —
    // relâcher la grappe là où rien n'a été compté crédite le jeton d'une AUTRE
    // passerelle. Ce témoin pin donc les DEUX moitiés de la même propriété.
    expect(mockGiveBack.mock.calls.every((c: any[]) => c[2].window === WINDOW)).toBe(true);
    expect(mockGiveBack.mock.calls.every((c: any[]) => 'clusterCounted' in c[2])).toBe(true);
  });

  it('un envoi NEUF ne rend rien', async () => {
    const world = makeWorld({
      success: true,
      data: { id: 'msg0011223344556677889901', conversationId: CONVERSATION_ID },
    });

    await world.handler.handleMessageSend(world.socket as never, TEXT_PAYLOAD as never, () => undefined);

    expect(mockGiveBack).not.toHaveBeenCalled();
  });

  it('un ÉCHEC ne rend rien, même sur un cid déjà vu', async () => {
    const world = makeWorld({ success: false, error: 'Permissions insuffisantes', data: { isDuplicate: true } });

    await world.handler.handleMessageSend(world.socket as never, TEXT_PAYLOAD as never, () => undefined);

    // Un geste refusé coûte une unité, comme partout (#20795).
    expect(mockGiveBack).not.toHaveBeenCalled();
  });

  it('le transport des PIÈCES JOINTES rend aussi — les deux portaient la garde COPIÉE', async () => {
    const world = makeWorld(REPLAY);

    await world.handler.handleMessageSendWithAttachments(world.socket as never, ATTACHMENT_PAYLOAD as never, () => undefined);

    expect(mockGiveBack.mock.calls.map((c: any[]) => c[0])).toEqual([
      USER_ID,
      `${USER_ID}:${CONVERSATION_ID}`,
    ]);
  });
});
