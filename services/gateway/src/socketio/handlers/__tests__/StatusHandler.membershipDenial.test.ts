/**
 * #5947 — `typing:start` refused for a lost conversation membership used to
 * be entirely silent: no broadcast, no callback (typing:start has none), no
 * signal of any kind. This suite covers the fix in isolation, split from
 * `StatusHandler.test.ts` per the file-size ratchet (#4531): that file is
 * already over its inherited budget (1323 lines) and must not grow.
 *
 * @jest-environment node
 */

import { describe, it, expect, beforeEach, jest } from '@jest/globals';

// ─── Mocks (must be defined before SUT import) ───────────────────────────────

const mockNormalizeConversationId = jest.fn() as jest.Mock<any>;
const mockGetConnectedUser = jest.fn() as jest.Mock<any>;
const mockValidateSocketEvent = jest.fn() as jest.Mock<any>;
const mockResolveParticipant = jest.fn() as jest.Mock<any>;
const mockResolveMembershipDenialReason = jest.fn() as jest.Mock<any>;

jest.mock('../../utils/socket-helpers', () => ({
  normalizeConversationId: (...args: unknown[]) => mockNormalizeConversationId(...args),
  getConnectedUser: (...args: unknown[]) => mockGetConnectedUser(...args),
}));

jest.mock('../../utils/participant-resolver', () => ({
  resolveParticipant: (...args: unknown[]) => mockResolveParticipant(...args),
  resolveMembershipDenialReason: (...args: unknown[]) => mockResolveMembershipDenialReason(...args),
}));

jest.mock('../../../middleware/validation.js', () => ({
  validateSocketEvent: (...args: unknown[]) => mockValidateSocketEvent(...args),
}));

jest.mock('../../../validation/socket-event-schemas.js', () => ({
  SocketTypingSchema: {},
}));

jest.mock('../../../utils/logger-enhanced.js', () => ({
  enhancedLogger: {
    child: () => ({
      debug: jest.fn(),
      info: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
    }),
  },
}));

import { StatusHandler } from '../StatusHandler';
import type { Socket } from 'socket.io';
import { SERVER_EVENTS, ROOMS } from '@meeshy/shared/types/socketio-events';

// ─── Factories ───────────────────────────────────────────────────────────────

const CONV_ID = '507f1f77bcf86cd799439011';
const USER_ID = '507f1f77bcf86cd799439012';
const SOCKET_ID = 'socket-abc';

function makePrisma(): any {
  return {
    conversation: { findUnique: jest.fn<any>().mockResolvedValue({ id: CONV_ID, identifier: 'test-conv' }) },
    participant: { findMany: jest.fn<any>().mockResolvedValue([]) },
    user: { findUnique: jest.fn<any>().mockResolvedValue(null), findMany: jest.fn<any>().mockResolvedValue([]) },
  };
}

/**
 * `leave` fait partie du contrat (#6051) : la branche de refus EXPIRE
 * l'autorisation en cache qu'est la room avant de signaler. Un double qui ne
 * le porte pas fait lever `TypeError: socket.leave is not a function` dans le
 * `try` du handler — dont le `catch` se contente de journaliser. Les cinq
 * témoins de cette suite tombaient alors sur `Number of calls: 0`, en accusant
 * le signal alors que rien n'y était arrivé.
 *
 * Ses trois voisins le portent depuis toujours : `ConversationHandler`,
 * `AdminAgentHandler`, `PostReactionHandler`.
 */
function makeSocket(): Socket {
  return {
    id: SOCKET_ID,
    to: jest.fn<any>().mockReturnValue({ emit: jest.fn(), except: jest.fn<any>().mockReturnValue({ emit: jest.fn() }) }),
    emit: jest.fn(),
    leave: jest.fn<any>().mockResolvedValue(undefined),
  } as unknown as Socket;
}

function makeHandler({
  prisma = makePrisma(),
  connectedUsers = new Map(),
  socketToUser = new Map([[SOCKET_ID, USER_ID]]),
}: {
  prisma?: any;
  connectedUsers?: Map<string, any>;
  socketToUser?: Map<string, string>;
} = {}) {
  return new StatusHandler({
    // #21081 — la room ne compte pas pour ces témoins : le refus
    // d'appartenance tombe avant toute lecture d'audience.
    io: { in: () => ({ fetchSockets: async () => [] }) },
    prisma,
    statusService: { updateLastSeen: jest.fn() } as any,
    privacyPreferencesService: { shouldShowTypingIndicator: jest.fn<any>().mockResolvedValue(true) } as any,
    connectedUsers,
    socketToUser,
    userSockets: new Map<string, Set<string>>(),
  });
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('StatusHandler.handleTypingStart — membership denial (#5947)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockNormalizeConversationId.mockResolvedValue(CONV_ID);
    mockValidateSocketEvent.mockReturnValue({ success: true, data: { conversationId: CONV_ID } });
    mockGetConnectedUser.mockReturnValue({
      user: { id: USER_ID, isAnonymous: false, socketId: SOCKET_ID, language: 'fr', resolvedLanguages: [] },
      realUserId: USER_ID,
    });
    mockResolveParticipant.mockResolvedValue(null);
    mockResolveMembershipDenialReason.mockResolvedValue('not_a_member');
  });

  it('signals the caller with conversation:join-error, naming the exact denial reason', async () => {
    mockResolveMembershipDenialReason.mockResolvedValue('no_longer_member');
    const socket = makeSocket();
    const handler = makeHandler();

    await handler.handleTypingStart(socket, { conversationId: CONV_ID });

    expect(socket.to).not.toHaveBeenCalled();
    expect(mockResolveMembershipDenialReason).toHaveBeenCalledWith(
      expect.objectContaining({ conversationId: CONV_ID, isAnonymous: false, userId: USER_ID })
    );
    expect(socket.emit).toHaveBeenCalledWith(SERVER_EVENTS.CONVERSATION_JOIN_ERROR, {
      conversationId: CONV_ID,
      reason: 'no_longer_member',
      message: 'Vous n\'êtes plus membre de cette conversation',
    });
  });

  it.each([
    ['not_a_member', 'Vous n\'êtes pas membre de cette conversation'],
    ['banned', 'Vous êtes banni de cette conversation'],
    ['no_longer_member', 'Vous n\'êtes plus membre de cette conversation'],
  ] as const)('emits the %s message matching ConversationHandler.handleConversationJoin', async (reason, message) => {
    mockResolveMembershipDenialReason.mockResolvedValue(reason);
    const socket = makeSocket();
    const handler = makeHandler();

    await handler.handleTypingStart(socket, { conversationId: CONV_ID });

    expect(socket.emit).toHaveBeenCalledWith(
      SERVER_EVENTS.CONVERSATION_JOIN_ERROR,
      expect.objectContaining({ reason, message })
    );
  });

  /**
   * L'expiration de l'autorisation en cache (#5947) n'était mesurée par RIEN :
   * le double n'avait pas de `leave`, donc aucune assertion ne pouvait porter
   * dessus. Son jumeau `ConversationHandler` a même un témoin d'ORDRE.
   */
  it('expires the cached room authorization before answering', async () => {
    const socket = makeSocket();
    const handler = makeHandler();

    await handler.handleTypingStart(socket, { conversationId: CONV_ID });

    expect(socket.leave).toHaveBeenCalledWith(ROOMS.conversation(CONV_ID));
  });

  /**
   * **Le témoin qui aurait attrapé #6051.** Le `leave` a été inséré en amont du
   * signal, sous un `catch` qui journalise : son échec emportait le refus avec
   * lui, et l'ancien membre retrouvait le silence complet de #5947.
   *
   * L'expiration est de la SÉCURITÉ, le signal est ce que le client VOIT. Rater
   * la première ne peut pas annuler le second.
   */
  it('still signals the refusal when expiring the room fails', async () => {
    const socket = makeSocket();
    (socket.leave as jest.Mock<any>).mockRejectedValue(new Error('adapter refused'));
    mockResolveMembershipDenialReason.mockResolvedValue('banned');
    const handler = makeHandler();

    await handler.handleTypingStart(socket, { conversationId: CONV_ID });

    expect(socket.emit).toHaveBeenCalledWith(
      SERVER_EVENTS.CONVERSATION_JOIN_ERROR,
      expect.objectContaining({ reason: 'banned' })
    );
  });

  it('resolves the anonymous participantId with the same id || fallback as resolveParticipant', async () => {
    const anonId = 'anon-participant-id';
    mockGetConnectedUser.mockReturnValue({
      user: { id: anonId, isAnonymous: true, socketId: SOCKET_ID, language: 'fr', resolvedLanguages: [] },
      realUserId: anonId,
    });
    const socketToUser = new Map([[SOCKET_ID, anonId]]);
    const connectedUsers = new Map([[anonId, { id: anonId, socketId: SOCKET_ID, isAnonymous: true, language: 'fr', resolvedLanguages: [] }]]);
    const socket = makeSocket();
    const handler = makeHandler({ connectedUsers, socketToUser });

    await handler.handleTypingStart(socket, { conversationId: CONV_ID });

    expect(mockResolveMembershipDenialReason).toHaveBeenCalledWith(
      expect.objectContaining({ isAnonymous: true, anonymousParticipantId: anonId })
    );
  });
});
