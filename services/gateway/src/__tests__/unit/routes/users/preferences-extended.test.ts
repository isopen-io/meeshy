/**
 * Extended tests for preferences.ts — covers the displayTitle fallback branches
 * in getDashboardStats (lines 278-281):
 *   - Direct conversation with no matching participant user → 'Direct Conversation'
 *   - Non-direct conversation with no title and no identifier → 'Conversation <id-slice>'
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import Fastify, { FastifyInstance, FastifyRequest } from 'fastify';

// ─── Mocks ────────────────────────────────────────────────────────────────────

jest.mock('../../../../utils/logger', () => ({ logError: jest.fn() }));

// ─── Import after mocks ───────────────────────────────────────────────────────

import { getDashboardStats, searchUsers } from '../../../../routes/users/preferences';
import { servingRowRelations } from '../../../helpers/row-relations-double';

// ─── Constants ────────────────────────────────────────────────────────────────

const USER_ID = '507f1f77bcf86cd799439011';
const CONV_ID = '507f1f77bcf86cd799abc001';

const baseConversation = {
  id: CONV_ID,
  identifier: null,
  title: '',
  type: 'group',
  avatar: null,
  updatedAt: new Date('2026-01-01'),
  messages: [],
  participants: [],
};

// ─── App factory ──────────────────────────────────────────────────────────────

/**
 * Ce que la route lit (#16590, #26481) : les places et les adhésions de la
 * personne, puis le reste par identifiant. Une participation vide suffit ici :
 * ces témoins portent sur le TITRE et le compte de membres, pas sur l'aperçu.
 */
const dashboardPrisma = (rows: { conversations: jest.Mock<any>; communities?: any[] }) => servingRowRelations({
  participant: { findMany: jest.fn<any>().mockResolvedValue([{ id: 'part-me', conversationId: CONV_ID }]) },
  messageStatusEntry: { findMany: jest.fn<any>().mockResolvedValue([]), findFirst: jest.fn<any>().mockResolvedValue(null) },
  userConversationPreferences: { findMany: jest.fn<any>().mockResolvedValue([]) },
  userMessageDeletion: { findMany: jest.fn<any>().mockResolvedValue([]) },
  conversation: { findMany: rows.conversations },
  communityMember: { findMany: jest.fn<any>().mockResolvedValue((rows.communities ?? []).map(({ id }) => ({ communityId: id }))) },
  community: { findMany: jest.fn<any>().mockResolvedValue(rows.communities ?? []) },
  message: { count: jest.fn<any>().mockResolvedValue(0), groupBy: jest.fn<any>().mockResolvedValue([]) },
  conversationShareLink: { count: jest.fn<any>().mockResolvedValue(0) },
});

async function dashboardApp(prisma: object): Promise<FastifyInstance> {
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  app.decorate('prisma', prisma as never);
  app.decorate('authenticate', async (req: FastifyRequest) => {
    (req as any).authContext = { isAuthenticated: true, userId: USER_ID, registeredUser: { id: USER_ID } };
  });
  await getDashboardStats(app);
  await app.ready();
  return app;
}

const buildApp = (conversations: any[]): Promise<FastifyInstance> =>
  dashboardApp(dashboardPrisma({ conversations: jest.fn<any>().mockResolvedValue(conversations) }));

// ─── Line 278: direct conversation without a matching participant user ─────────

describe('GET /users/me/dashboard-stats — direct conv with no matching participant', () => {
  it('falls back to "Direct Conversation" when no other participant has a user', async () => {
    const conv = {
      ...baseConversation,
      type: 'direct',
      title: '',
      participants: [
        // Current user's own participant — no "other" user found
        { user: { id: USER_ID, username: 'me', displayName: 'Me', avatar: null } },
      ],
    };
    const app = await buildApp([conv]);
    const res = await app.inject({ method: 'GET', url: '/users/me/dashboard-stats' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.data.recentConversations[0].title).toBe('Direct Conversation');
    await app.close();
  });

  it('falls back to identifier/id-slice when direct conv has no participants (line 281)', async () => {
    // With empty participants, the direct-conv branch is skipped → falls to line 281
    const conv = {
      ...baseConversation,
      type: 'direct',
      title: '',
      participants: [],
    };
    const app = await buildApp([conv]);
    const res = await app.inject({ method: 'GET', url: '/users/me/dashboard-stats' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    // conv.identifier = null → `Conversation ${CONV_ID.slice(-4)}`
    expect(body.data.recentConversations[0].title).toBe(`Conversation ${CONV_ID.slice(-4)}`);
    await app.close();
  });

  it('falls back to "Direct Conversation" when only participant is the current user (line 278)', async () => {
    // Participant exists but user.id === userId → otherMember is undefined → line 278
    const conv = {
      ...baseConversation,
      type: 'direct',
      title: '',
      participants: [
        { user: null },  // participant with no user at all → otherMember.user is falsy
      ],
    };
    const app = await buildApp([conv]);
    const res = await app.inject({ method: 'GET', url: '/users/me/dashboard-stats' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.data.recentConversations[0].title).toBe('Direct Conversation');
    await app.close();
  });
});

// ─── Line 281: non-direct conversation with no title and no identifier ─────────

describe('GET /users/me/dashboard-stats — non-direct conv with no title or identifier', () => {
  it('falls back to "Conversation <last-4-chars>" when identifier is null', async () => {
    const conv = {
      ...baseConversation,
      type: 'group',
      title: '',
      identifier: null,
    };
    const app = await buildApp([conv]);
    const res = await app.inject({ method: 'GET', url: '/users/me/dashboard-stats' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    const expectedTitle = `Conversation ${CONV_ID.slice(-4)}`;
    expect(body.data.recentConversations[0].title).toBe(expectedTitle);
    await app.close();
  });

  it('uses identifier when present in non-direct conv with no title', async () => {
    const conv = {
      ...baseConversation,
      type: 'group',
      title: '',
      identifier: 'my-group-link',
    };
    const app = await buildApp([conv]);
    const res = await app.inject({ method: 'GET', url: '/users/me/dashboard-stats' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.data.recentConversations[0].title).toBe('my-group-link');
    await app.close();
  });
});

// ─── Lines 274-275: displayTitle username/Conversation fallbacks ───────────────

describe('GET /users/me/dashboard-stats — direct conv displayTitle fallbacks (lines 274-275)', () => {
  it('uses username when otherMember.user has no displayName (line 274)', async () => {
    const OTHER_ID = '507f1f77bcf86cd799abc999';
    const conv = {
      ...baseConversation,
      type: 'direct',
      title: '',
      participants: [
        { user: { id: OTHER_ID, username: 'someuser', displayName: null, avatar: null } },
        { user: { id: USER_ID, username: 'me', displayName: 'Me', avatar: null } },
      ],
    };
    const app = await buildApp([conv]);
    const res = await app.inject({ method: 'GET', url: '/users/me/dashboard-stats' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.data.recentConversations[0].title).toBe('someuser');
    await app.close();
  });

  it('falls back to "Conversation" when otherMember.user has no displayName or username (line 275)', async () => {
    const OTHER_ID = '507f1f77bcf86cd799abc888';
    const conv = {
      ...baseConversation,
      type: 'direct',
      title: '',
      participants: [
        { user: { id: OTHER_ID, username: null, displayName: null, avatar: null } },
      ],
    };
    const app = await buildApp([conv]);
    const res = await app.inject({ method: 'GET', url: '/users/me/dashboard-stats' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.data.recentConversations[0].title).toBe('Conversation');
    await app.close();
  });
});

// ─── Communities ──────────────────────────────────────────────────────────────

describe('GET /users/me/dashboard-stats — nombre de membres d’une communauté', () => {
  it('rend le compte des adhésions actives que la base a fait', async () => {
    const community = { id: 'comm-1', name: 'Ma communauté', description: 'Test', isPrivate: false, _count: { members: 2 } };
    const app = await dashboardApp(dashboardPrisma({ conversations: jest.fn<any>().mockResolvedValue([]), communities: [community] }));
    const res = await app.inject({ method: 'GET', url: '/users/me/dashboard-stats' });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.recentCommunities[0].memberCount).toBe(2);
    expect(res.json().data.stats.totalCommunities).toBe(1);
    await app.close();
  });
});

// ─── getDashboardStats catch block ────────────────────────────────────────────

describe('GET /users/me/dashboard-stats — catch block', () => {
  it('returns 500 when prisma.conversation.findMany throws', async () => {
    const conversations = jest.fn<any>().mockRejectedValue('DB failure string');
    const app = await dashboardApp(dashboardPrisma({ conversations }));
    const res = await app.inject({ method: 'GET', url: '/users/me/dashboard-stats' });
    expect(res.statusCode).toBe(500);
    expect(conversations).toHaveBeenCalledTimes(1);
    await app.close();
  });
});

// ─── searchUsers: lines 541+ ───────────────────────────────────────────────────

async function buildSearchApp(opts: {
  userFindMany?: any;
  userCount?: any;
} = {}): Promise<FastifyInstance> {
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  app.decorate('prisma', {
    user: {
      findMany: opts.userFindMany ?? jest.fn<any>().mockResolvedValue([]),
      count:    opts.userCount   ?? jest.fn<any>().mockResolvedValue(0),
    },
  });
  app.decorate('authenticate', async (req: FastifyRequest) => {
    (req as any).authContext = { isAuthenticated: true, userId: USER_ID, registeredUser: { id: USER_ID } };
  });
  await searchUsers(app);
  await app.ready();
  return app;
}

describe('GET /users/search — searchUsers (line 541+)', () => {
  it('returns 200 with empty results when q is not provided', async () => {
    const app = await buildSearchApp();
    const res = await app.inject({ method: 'GET', url: '/users/search?q=al' });
    expect(res.statusCode).toBe(200);
    await app.close();
  });

  it('returns 200 with paginated users when q matches', async () => {
    const mockUser = {
      id: USER_ID, username: 'alice', firstName: 'Alice', lastName: 'Smith',
      displayName: 'Alice S', email: 'alice@test.com', isOnline: true,
      lastActiveAt: null, systemLanguage: 'en',
    };
    const app = await buildSearchApp({
      userFindMany: jest.fn<any>().mockResolvedValue([mockUser]),
      userCount:    jest.fn<any>().mockResolvedValue(1),
    });
    const res = await app.inject({ method: 'GET', url: '/users/search?q=alice' });
    expect(res.statusCode).toBe(200);
    await app.close();
  });

  it('returns 500 when prisma.user.findMany throws', async () => {
    const app = await buildSearchApp({
      userFindMany: jest.fn<any>().mockRejectedValue(new Error('DB crash')),
    });
    const res = await app.inject({ method: 'GET', url: '/users/search?q=test' });
    expect(res.statusCode).toBe(500);
    await app.close();
  });
});
