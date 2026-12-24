/**
 * mentions-routes.test.ts
 *
 * Tests for:
 *   GET /mentions/messages/:messageId — returns users mentioned in a message
 *   GET /mentions/me                  — returns recent mentions for current user
 *   GET /mentions/suggestions error path — 500 on unexpected error
 *
 * @jest-environment node
 */

import { describe, it, expect, beforeAll, afterAll, jest } from '@jest/globals';
import Fastify, { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { MESSAGE_PROTECTION_SELECT } from '../../../routes/conversations/messageProtectionProjection';

const VALID_MESSAGE_ID = '507f1f77bcf86cd799439011';
const VALID_CONV_ID = '507f1f77bcf86cd799439022';
const USER_ID = '507f1f77bcf86cd799439099';

// ─── Module-level mocks ───────────────────────────────────────────────────────

const mockGetMentionsForMessage = jest.fn<any>();
const mockGetRecentMentionsForUser = jest.fn<any>();
const mockGetSuggestionsForConversation = jest.fn<any>();
const mockGetSuggestionsForPost = jest.fn<any>();

jest.mock('../../../services/MentionService', () => ({
  MentionService: jest.fn().mockImplementation(() => ({
    getMentionsForMessage: mockGetMentionsForMessage,
    getRecentMentionsForUser: mockGetRecentMentionsForUser,
    getUserSuggestionsForConversation: mockGetSuggestionsForConversation,
    getUserSuggestionsForPost: mockGetSuggestionsForPost,
  })),
}));

const mockPrismaMessageFindFirst = jest.fn<any>();
// `loadReaderHistoryFloor` lit la ligne participant du lecteur : sans elle, le
// plancher n'est pas « absent », il est ILLISIBLE — et cette route rendrait 500
// au lieu de servir.
const mockPrismaParticipantFindFirst = jest.fn<any>();

jest.mock('../../../middleware/auth', () => ({
  createUnifiedAuthMiddleware: jest.fn(
    () =>
      async (
        request: import('fastify').FastifyRequest,
        reply: import('fastify').FastifyReply
      ): Promise<void> => {
        const token = request.headers['authorization'];
        if (!token) {
          await reply.code(401).send({ success: false, error: 'Authentification requise' });
          return;
        }
        (request as unknown as Record<string, unknown>).authContext = {
          type: 'registered',
          userId: USER_ID,
          hasFullAccess: true,
        };
      }
  ),
  UnifiedAuthRequest: {},
}));

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: {
    child: jest.fn(() => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() })),
  },
}));

// ─── Helpers ─────────────────────────────────────────────────────────────────

/**
 * #16583 — la participation du lecteur PAR CONVERSATION, et ses échéances
 * d'éphémère. `GET /mentions/me` applique désormais les deux coupures de
 * service par lecteur, donc lit ces deux surfaces.
 *
 * Elles sont RENDUES, pas seulement déclarées : un double qui lève sur une
 * surface que la production appelle fait répondre 500 à cette route, laquelle
 * échoue CLOSED sur toute lecture de protection illisible — c'est déjà la
 * posture de son plancher d'historique (voir le commentaire de
 * `mockPrismaParticipantFindFirst` ci-dessus). Le défaut n'était donc pas dans
 * la route mais dans l'étroitesse de ce double : un double partiel ne se
 * signale qu'au moment où le module GRANDIT.
 */
const mockPrismaParticipantFindMany = jest.fn<any>();
const mockPrismaStatusEntryFindMany = jest.fn<any>();
const mockPrismaStatusEntryFindFirst = jest.fn<any>();

function makePrisma() {
  return {
    message: { findFirst: mockPrismaMessageFindFirst, findMany: jest.fn<any>().mockResolvedValue([]) },
    participant: { findFirst: mockPrismaParticipantFindFirst, findMany: mockPrismaParticipantFindMany },
    messageStatusEntry: {
      findMany: mockPrismaStatusEntryFindMany,
      findFirst: mockPrismaStatusEntryFindFirst,
    },
    conversationShareLink: { findUnique: jest.fn<any>().mockResolvedValue(null) },
  } as unknown as PrismaClient;
}

/** Le lecteur participe, et aucun éphémère ne décompte : le cas nominal. */
function resetReaderSurfaces(): void {
  mockPrismaParticipantFindMany.mockResolvedValue([
    { id: '507f1f77bcf86cd7994390aa', conversationId: VALID_CONV_ID, userId: USER_ID },
  ]);
  mockPrismaStatusEntryFindMany.mockResolvedValue([]);
  mockPrismaStatusEntryFindFirst.mockResolvedValue(null);
}

async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  app.decorate('prisma', makePrisma());
  const { default: mentionRoutes } = await import('../../../routes/mentions');
  await app.register(mentionRoutes);
  await app.ready();
  return app;
}

const AUTH_HEADER = { authorization: 'Bearer token' };

const MESSAGE_AT = new Date('2026-06-01T10:00:00.000Z');
const makeMessageRow = (overrides: Record<string, unknown> = {}) => ({
  id: VALID_MESSAGE_ID,
  conversationId: VALID_CONV_ID,
  createdAt: MESSAGE_AT,
  ...overrides,
});

// ─── GET /mentions/messages/:messageId ───────────────────────────────────────

describe('GET /mentions/messages/:messageId', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    mockPrismaMessageFindFirst.mockResolvedValue(makeMessageRow());
    mockGetMentionsForMessage.mockResolvedValue([]);
    app = await buildApp();
  });

  afterAll(() => app.close());

  beforeEach(() => {
    jest.clearAllMocks();
    mockPrismaMessageFindFirst.mockResolvedValue(makeMessageRow());
    mockPrismaParticipantFindFirst.mockResolvedValue(null);
    mockGetMentionsForMessage.mockResolvedValue([]);
    resetReaderSurfaces();
  });

  it('returns 401 when no authorization header', async () => {
    const res = await app.inject({ method: 'GET', url: `/mentions/messages/${VALID_MESSAGE_ID}` });
    expect(res.statusCode).toBe(401);
  });

  it('returns 404 when message not found or access denied', async () => {
    mockPrismaMessageFindFirst.mockResolvedValue(null);

    const res = await app.inject({
      method: 'GET',
      url: `/mentions/messages/${VALID_MESSAGE_ID}`,
      headers: AUTH_HEADER,
    });
    expect(res.statusCode).toBe(404);
  });

  it('returns 200 with empty array when no mentions', async () => {
    mockGetMentionsForMessage.mockResolvedValue([]);

    const res = await app.inject({
      method: 'GET',
      url: `/mentions/messages/${VALID_MESSAGE_ID}`,
      headers: AUTH_HEADER,
    });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body) as { success: boolean; data: unknown[] };
    expect(body.success).toBe(true);
    expect(body.data).toEqual([]);
  });

  it('returns 200 with mapped mention objects', async () => {
    const mentionedUser = {
      id: 'user-abc',
      username: 'alice',
      displayName: 'Alice',
      avatar: null,
    };
    mockGetMentionsForMessage.mockResolvedValue([mentionedUser]);

    const res = await app.inject({
      method: 'GET',
      url: `/mentions/messages/${VALID_MESSAGE_ID}`,
      headers: AUTH_HEADER,
    });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body) as { success: boolean; data: any[] };
    expect(body.data).toHaveLength(1);
    expect(body.data[0]).toMatchObject({
      mentionedUserId: 'user-abc',
      messageId: VALID_MESSAGE_ID,
      mentionedUser: { id: 'user-abc', username: 'alice', displayName: 'Alice' },
    });
  });

  it('calls getMentionsForMessage with the messageId param', async () => {
    await app.inject({
      method: 'GET',
      url: `/mentions/messages/${VALID_MESSAGE_ID}`,
      headers: AUTH_HEADER,
    });
    expect(mockGetMentionsForMessage).toHaveBeenCalledWith(VALID_MESSAGE_ID);
  });

  it('returns 500 on unexpected service error', async () => {
    mockGetMentionsForMessage.mockRejectedValue(new Error('db timeout'));

    const res = await app.inject({
      method: 'GET',
      url: `/mentions/messages/${VALID_MESSAGE_ID}`,
      headers: AUTH_HEADER,
    });
    expect(res.statusCode).toBe(500);
  });

  /**
   * Cette route RÉVÈLE deux choses d'un message : qu'il existe, et qui y est
   * mentionné. Sous le plancher d'historique du lecteur, ni l'une ni l'autre ne
   * lui appartiennent — d'où 404 et non 403, comme le fil (`threads.ts`) et
   * l'épinglé : un message d'avant l'arrivée n'est pas interdit, il n'existe pas
   * pour ce lecteur, et un 403 confirmerait précisément ce qu'on lui cache.
   */
  describe('plancher d’historique', () => {
    const FLOOR = new Date('2026-07-01T00:00:00.000Z');
    const boundReader = (floor: Date) => {
      mockPrismaParticipantFindFirst.mockResolvedValue({
        role: 'member', joinedAt: floor, shareLinkId: null, permissions: { canViewHistory: false },
      });
    };

    it('rend 404 pour un message ANTÉRIEUR au plancher, sans lire ses mentions', async () => {
      boundReader(FLOOR);

      const res = await app.inject({
        method: 'GET',
        url: `/mentions/messages/${VALID_MESSAGE_ID}`,
        headers: AUTH_HEADER,
      });

      expect(res.statusCode).toBe(404);
      expect(mockGetMentionsForMessage).not.toHaveBeenCalled();
    });

    it('sert un message écrit DEPUIS l’arrivée', async () => {
      boundReader(new Date('2026-01-01T00:00:00.000Z'));

      const res = await app.inject({
        method: 'GET',
        url: `/mentions/messages/${VALID_MESSAGE_ID}`,
        headers: AUTH_HEADER,
      });

      expect(res.statusCode).toBe(200);
      expect(mockGetMentionsForMessage).toHaveBeenCalledWith(VALID_MESSAGE_ID);
    });

    it('sert un message posté À l’instant exact du plancher — la borne est inclusive', async () => {
      boundReader(MESSAGE_AT);

      const res = await app.inject({
        method: 'GET',
        url: `/mentions/messages/${VALID_MESSAGE_ID}`,
        headers: AUTH_HEADER,
      });

      expect(res.statusCode).toBe(200);
    });
  });
});

// ─── GET /mentions/me ─────────────────────────────────────────────────────────

function makeMention(overrides: Record<string, unknown> = {}) {
  return {
    id: 'mention-1',
    messageId: VALID_MESSAGE_ID,
    mentionedAt: new Date('2025-01-01T00:00:00Z'),
    message: {
      id: VALID_MESSAGE_ID,
      content: 'hello @alice',
      conversationId: VALID_CONV_ID,
      senderId: 'participant-1',
      createdAt: new Date('2025-01-01T00:00:00Z'),
      sender: {
        id: 'participant-1',
        userId: 'user-sender',
        displayName: 'Bob',
        avatar: null,
        user: { username: 'bob' },
      },
      conversation: {
        id: VALID_CONV_ID,
        title: 'Test convo',
        type: 'GROUP',
      },
    },
    ...overrides,
  };
}

describe('GET /mentions/me', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    mockGetRecentMentionsForUser.mockResolvedValue([]);
    resetReaderSurfaces();
    app = await buildApp();
  });

  afterAll(() => app.close());

  beforeEach(() => {
    jest.clearAllMocks();
    mockGetRecentMentionsForUser.mockResolvedValue([]);
    resetReaderSurfaces();
  });

  it('returns 401 when no authorization header', async () => {
    const res = await app.inject({ method: 'GET', url: '/mentions/me' });
    expect(res.statusCode).toBe(401);
  });

  it('returns 200 with empty array when no mentions', async () => {
    const res = await app.inject({ method: 'GET', url: '/mentions/me', headers: AUTH_HEADER });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body) as { success: boolean; data: unknown[] };
    expect(body.success).toBe(true);
    expect(body.data).toEqual([]);
  });

  it('returns 200 with mapped mention objects', async () => {
    mockGetRecentMentionsForUser.mockResolvedValue([makeMention()]);

    const res = await app.inject({ method: 'GET', url: '/mentions/me', headers: AUTH_HEADER });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body) as { success: boolean; data: any[] };
    expect(body.data).toHaveLength(1);
    expect(body.data[0]).toMatchObject({
      id: 'mention-1',
      messageId: VALID_MESSAGE_ID,
      message: {
        id: VALID_MESSAGE_ID,
        content: 'hello @alice',
        conversationId: VALID_CONV_ID,
        sender: { username: 'bob', displayName: 'Bob' },
        conversation: { id: VALID_CONV_ID, title: 'Test convo', type: 'GROUP' },
      },
    });
  });

  it('passes limit query param to service', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/mentions/me?limit=10',
      headers: AUTH_HEADER,
    });
    expect(res.statusCode).toBe(200);
    expect(mockGetRecentMentionsForUser).toHaveBeenCalledWith(USER_ID, 10);
  });

  it('uses schema default limit of 20 when not provided', async () => {
    await app.inject({ method: 'GET', url: '/mentions/me', headers: AUTH_HEADER });
    expect(mockGetRecentMentionsForUser).toHaveBeenCalledWith(USER_ID, 20);
  });

  it('falls back to limit=50 when limit=0 is provided (falsy guard)', async () => {
    const res = await app.inject({ method: 'GET', url: '/mentions/me?limit=0', headers: AUTH_HEADER });
    expect(res.statusCode).toBe(200);
    expect(mockGetRecentMentionsForUser).toHaveBeenCalledWith(USER_ID, 50);
  });

  it('maps sender=null correctly when no sender participant', async () => {
    const mention = makeMention();
    (mention as any).message.sender = null;
    mockGetRecentMentionsForUser.mockResolvedValue([mention]);

    const res = await app.inject({ method: 'GET', url: '/mentions/me', headers: AUTH_HEADER });
    const body = JSON.parse(res.body) as { success: boolean; data: any[] };
    expect(body.data[0].message.sender).toBeNull();
  });

  it('returns 500 on unexpected service error', async () => {
    mockGetRecentMentionsForUser.mockRejectedValue(new Error('connection refused'));

    const res = await app.inject({ method: 'GET', url: '/mentions/me', headers: AUTH_HEADER });
    expect(res.statusCode).toBe(500);
  });

  // #16558 — cette porte sert `Message.content`, elle doit donc le bloc de
  // protection (#4885 critère 4). Sans lui, un message à VUE UNIQUE ou FLOUTÉ
  // qui mentionne quelqu'un lui arrivait en clair et sans un seul drapeau : la
  // garde cliente lit `isViewOnce`, qui était absent de la réponse, donc la
  // bulle n'était ni voilée ni protégée du transfert.
  //
  // Le témoin traverse `app.inject` — donc la sérialisation — et lit les clés
  // attendues DEPUIS la constante partagée, pour qu'une famille de protection
  // ajoutée demain le fasse tomber plutôt que de passer en silence.
  it('sert les drapeaux de protection d’un message mentionnant', async () => {
    const mention = makeMention();
    Object.assign((mention as any).message, {
      isViewOnce: true,
      maxViewOnceCount: 1,
      viewOnceCount: 0,
      isBlurred: false,
      effectFlags: 0,
      ephemeralDuration: null,
      expiresAt: null,
      lifetimeSeconds: 3600,
      lifetimeStartedAt: '2999-01-01T10:00:00.000Z',
      lifetimeEndsAt: '2999-01-01T11:00:00.000Z',
    });
    mockGetRecentMentionsForUser.mockResolvedValue([mention]);

    const res = await app.inject({ method: 'GET', url: '/mentions/me', headers: AUTH_HEADER });
    const body = JSON.parse(res.body) as { data: any[] };

    for (const field of Object.keys(MESSAGE_PROTECTION_SELECT).filter((key) => key !== 'lifetimeStartedAt')) {
      expect(body.data[0].message).toHaveProperty(field);
    }
    expect(body.data[0].message.isViewOnce).toBe(true);
  });
});

// ─── GET /mentions/suggestions — 500 error path ───────────────────────────────

describe('GET /mentions/suggestions — internal server error path', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    mockGetSuggestionsForConversation.mockResolvedValue([]);
    app = await buildApp();
  });

  afterAll(() => app.close());

  it('returns 500 when service throws non-access-denied error', async () => {
    mockGetSuggestionsForConversation.mockRejectedValue(new Error('redis timeout'));

    const res = await app.inject({
      method: 'GET',
      url: `/mentions/suggestions?conversationId=${VALID_CONV_ID}`,
      headers: AUTH_HEADER,
    });
    expect(res.statusCode).toBe(500);
  });

  it('returns 500 when service throws a non-Error value (string)', async () => {
    // Covers the `error instanceof Error ? ... : String(error)` false branches
    // in fastify.log.error object literal (lines 104-105 in mentions.ts)
    mockGetSuggestionsForConversation.mockRejectedValue('string error, not an Error instance');

    const res = await app.inject({
      method: 'GET',
      url: `/mentions/suggestions?conversationId=${VALID_CONV_ID}`,
      headers: AUTH_HEADER,
    });
    expect(res.statusCode).toBe(500);
  });
});
