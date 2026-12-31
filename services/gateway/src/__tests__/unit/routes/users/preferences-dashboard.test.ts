/**
 * Unit tests for getDashboardStats route (preferences.ts)
 * Tests GET /users/me/dashboard-stats.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, beforeAll, afterAll } from '@jest/globals';
import Fastify, { FastifyInstance, FastifyRequest } from 'fastify';

// ─── Mocks ────────────────────────────────────────────────────────────────────

jest.mock('../../../../utils/logger', () => ({ logError: jest.fn() }));

// ─── Import after mocks ───────────────────────────────────────────────────────

import { getDashboardStats } from '../../../../routes/users/preferences';
import { openCommunities } from '../../../../services/community-activity-reads';
import { CONVERSATION_LAST_MESSAGE_PREVIEW_QUERY } from '../../../../routes/conversations/core-selects';
import { withoutCaptureNotices } from '../../../../services/messaging/captureNoticeVisibility';
import { rowsReadOf, servingRowRelations } from '../../../helpers/row-relations-double';

// ─── Constants ────────────────────────────────────────────────────────────────

const USER_ID = '507f1f77bcf86cd799439011';

const mockConversation = {
  id: 'conv-1',
  identifier: 'conv-identifier',
  title: 'Test Chat',
  type: 'group',
  avatar: null,
  updatedAt: new Date('2026-01-01'),
  messages: [{ id: 'msg-1', content: 'Hello', createdAt: new Date('2026-01-01'), sender: { userId: USER_ID, displayName: 'Alice', user: { username: 'alice' } } }],
  participants: [{ user: { id: USER_ID, username: 'alice', displayName: 'Alice', avatar: null } }],
};

const mockCommunity = {
  id: 'comm-1',
  name: 'Test Community',
  description: 'A community',
  avatar: null,
  isPrivate: false,
  updatedAt: new Date('2026-01-01'),
  _count: { members: 5, Conversation: 2 },
  members: [{ user: { id: USER_ID, username: 'alice', displayName: 'Alice', avatar: null } }],
};

// ─── App factory ──────────────────────────────────────────────────────────────

async function buildApp(
  auth: 'authenticated' | 'unauthenticated' = 'authenticated',
  prismaOverrides: Record<string, any> = {}
): Promise<FastifyInstance> {
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });

  const prisma = {
    conversation: {
      findMany: jest.fn().mockResolvedValue([mockConversation]),
    },
    communityMember: {
      findMany: jest.fn().mockResolvedValue([{ communityId: 'comm-1' }, { communityId: 'comm-2' }]),
    },
    community: {
      findMany: jest.fn().mockResolvedValue([mockCommunity]),
      // #26931 — le compte des communautés OUVERTES, distinct des deux adhésions actives du double.
      count: jest.fn().mockResolvedValue(1),
    },
    message: {
      count: jest.fn().mockResolvedValue(42),
      groupBy: jest.fn().mockResolvedValue([{ conversationId: 'conv-1' }]),
      // #16590 — la reprise CIBLÉE du dernier message visible, quand l'aperçu
      // de la requête est masqué pour ce lecteur. Aucun repli par défaut.
      findFirst: jest.fn().mockResolvedValue(null),
    },
    // #16590 — les surfaces que la résolution d'aperçu par lecteur LIT.
    // Le double les RÉGLE au cas nominal (rien de masqué, aucun plancher) :
    // un double partiel ne se signale qu'au moment où le module GRANDIT, et
    // c'est exactement ce qui vient d'arriver ici.
    participant: {
      // La participation du LECTEUR dans la conversation de la page : sans
      // elle, l'aperçu est retiré — l'absence ne vaut pas autorisation.
      findMany: jest.fn().mockResolvedValue([
        { id: 'p-reader', conversationId: 'conv-1', role: 'member', joinedAt: new Date('2025-01-01'), shareLinkId: null, historyVisibleFrom: null, permissions: null, anonymousSession: null, user: { role: 'USER' } },
      ]),
    },
    userConversationPreferences: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    userMessageDeletion: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    conversationShareLink: {
      count: jest.fn().mockResolvedValue(5),
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn().mockResolvedValue(null),
    },
    ...prismaOverrides,
  };

  app.decorate('prisma', servingRowRelations(prisma));
  app.decorate('authenticate', async (req: FastifyRequest) => {
    (req as any).authContext = auth === 'authenticated'
      ? { isAuthenticated: true, userId: USER_ID, registeredUser: { id: USER_ID } }
      : { isAuthenticated: false, registeredUser: null };
  });

  await getDashboardStats(app);
  await app.ready();
  return app;
}

// ─── GET /users/me/dashboard-stats ───────────────────────────────────────────

describe('GET /users/me/dashboard-stats (unauthenticated)', () => {
  let app: FastifyInstance;
  beforeAll(async () => { app = await buildApp('unauthenticated'); });
  afterAll(async () => { await app.close(); });

  it('returns 401 when not authenticated', async () => {
    const res = await app.inject({ method: 'GET', url: '/users/me/dashboard-stats' });
    expect(res.statusCode).toBe(401);
  });
});

describe('GET /users/me/dashboard-stats (authenticated)', () => {
  let app: FastifyInstance;
  beforeAll(async () => { app = await buildApp(); });
  afterAll(async () => { await app.close(); });

  it('returns 200 with dashboard stats', async () => {
    const res = await app.inject({ method: 'GET', url: '/users/me/dashboard-stats' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.success).toBe(true);
    expect(body.data).toBeDefined();
    expect(body.data.stats).toBeDefined();
    expect(typeof body.data.stats.totalConversations).toBe('number');
    expect(Array.isArray(body.data.recentConversations)).toBe(true);
    expect(Array.isArray(body.data.recentCommunities)).toBe(true);
  });

  it('returns correct stats values', async () => {
    const res = await app.inject({ method: 'GET', url: '/users/me/dashboard-stats' });
    const body = res.json();
    expect(body.data.stats.totalConversations).toBe(1);
    expect(body.data.stats.activeConversations).toBe(1);
    // #26931 — `count` des communautés ouvertes (1), pas le nombre d'adhésions actives (2).
    expect(body.data.stats.totalCommunities).toBe(1);
    expect(body.data.stats.totalLinks).toBe(5);
    expect(body.data.recentConversations).toHaveLength(1);
    expect(body.data.recentCommunities).toHaveLength(1);
  });
});

describe('GET /users/me/dashboard-stats (#26931 — communautés ouvertes seulement)', () => {
  it('sert totalCommunities depuis community.count, pas depuis le nombre d’adhésions actives', async () => {
    const app = await buildApp('authenticated', {
      community: { findMany: jest.fn().mockResolvedValue([mockCommunity]), count: jest.fn().mockResolvedValue(7) },
    });
    const res = await app.inject({ method: 'GET', url: '/users/me/dashboard-stats' });
    expect(res.statusCode).toBe(200);
    // Deux adhésions actives dans le double, une ligne servie : le 7 ne peut venir que de `count`.
    expect(res.json().data.stats.totalCommunities).toBe(7);
    expect(res.json().data.recentCommunities).toHaveLength(1);
    await app.close();
  });

  it('filtre findMany et count par la loi openCommunities, bornés aux identifiants propres', async () => {
    const findMany = jest.fn().mockResolvedValue([mockCommunity]);
    const count = jest.fn().mockResolvedValue(1);
    const app = await buildApp('authenticated', { community: { findMany, count } });
    const res = await app.inject({ method: 'GET', url: '/users/me/dashboard-stats' });
    expect(res.statusCode).toBe(200);
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(count).toHaveBeenCalledTimes(1);
    const findWhere = (findMany.mock.calls[0]?.[0] as { where: Record<string, unknown> }).where;
    const countWhere = (count.mock.calls[0]?.[0] as { where: Record<string, unknown> }).where;
    expect(findWhere).toEqual(expect.objectContaining({ id: { in: ['comm-1', 'comm-2'] }, ...openCommunities }));
    expect(countWhere).toEqual(findWhere);
    // Ni `deletedAt`, ni `isActive` écrits à la main : la date décide, par la seule source.
    expect(Object.keys(findWhere)).not.toContain('deletedAt');
    expect(Object.keys(findWhere)).not.toContain('isActive');
    await app.close();
  });

  it('sans adhésion, sert [] et 0 bornés par l’identifiant sentinelle', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const count = jest.fn().mockResolvedValue(0);
    const app = await buildApp('authenticated', {
      communityMember: { findMany: jest.fn().mockResolvedValue([]) },
      community: { findMany, count },
    });
    const res = await app.inject({ method: 'GET', url: '/users/me/dashboard-stats' });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.stats.totalCommunities).toBe(0);
    expect(res.json().data.recentCommunities).toEqual([]);
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(count).toHaveBeenCalledTimes(1);
    const findWhere = (findMany.mock.calls[0]?.[0] as { where: Record<string, unknown> }).where;
    expect(findWhere).toEqual(expect.objectContaining({ id: { in: ['0'.repeat(24)] }, ...openCommunities }));
    await app.close();
  });

  it('propague l’erreur de community.count en 500, sans la rattraper', async () => {
    const app = await buildApp('authenticated', {
      community: { findMany: jest.fn().mockResolvedValue([mockCommunity]), count: jest.fn().mockRejectedValue(new Error('DB error')) },
    });
    const res = await app.inject({ method: 'GET', url: '/users/me/dashboard-stats' });
    expect(res.statusCode).toBe(500);
    await app.close();
  });
});

describe('GET /users/me/dashboard-stats (communauté nommée avant #16786)', () => {
  let app: FastifyInstance;
  beforeAll(async () => {
    app = await buildApp('authenticated', {
      community: { findMany: jest.fn().mockResolvedValue([{ ...mockCommunity, name: 'Tom &amp; Jerry &lt;3', description: '3 &gt; 2' }]), count: jest.fn().mockResolvedValue(1) },
    });
  });
  afterAll(async () => { await app.close(); });

  it('#20063 — sert le nom et la description tels qu\u2019écrits', async () => {
    const res = await app.inject({ method: 'GET', url: '/users/me/dashboard-stats' });
    expect(res.json().data.recentCommunities[0]).toMatchObject({ name: 'Tom & Jerry <3', description: '3 > 2' });
  });
});

describe('GET /users/me/dashboard-stats (direct conversation without title)', () => {
  let app: FastifyInstance;
  beforeAll(async () => {
    const directConv = {
      ...mockConversation,
      title: '',
      type: 'direct',
      participants: [
        { user: { id: 'other-user', username: 'bob', displayName: 'Bob', avatar: null } },
        { user: { id: USER_ID, username: 'alice', displayName: 'Alice', avatar: null } },
      ],
    };
    app = await buildApp('authenticated', {
      conversation: { findMany: jest.fn().mockResolvedValue([directConv]) },
    });
  });
  afterAll(async () => { await app.close(); });

  it('returns 200 and resolves title from other participant', async () => {
    const res = await app.inject({ method: 'GET', url: '/users/me/dashboard-stats' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.data.recentConversations[0].title).toBe('Bob');
  });
});

describe('GET /users/me/dashboard-stats (direct conversation avatar resolution)', () => {
  it('falls back to the other participant avatar when the conversation avatar is blank', async () => {
    const directConv = {
      ...mockConversation,
      type: 'direct',
      avatar: '   ',
      participants: [
        { user: { id: 'other-user', username: 'bob', displayName: 'Bob', avatar: 'https://cdn.meeshy.test/bob.png' } },
        { user: { id: USER_ID, username: 'alice', displayName: 'Alice', avatar: null } },
      ],
    };
    const app = await buildApp('authenticated', {
      conversation: { findMany: jest.fn().mockResolvedValue([directConv]) },
    });
    const res = await app.inject({ method: 'GET', url: '/users/me/dashboard-stats' });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.recentConversations[0].avatar).toBe('https://cdn.meeshy.test/bob.png');
    await app.close();
  });

  it('never leaks a blank string as the resolved avatar', async () => {
    const groupConv = { ...mockConversation, type: 'group', avatar: '' };
    const app = await buildApp('authenticated', {
      conversation: { findMany: jest.fn().mockResolvedValue([groupConv]) },
    });
    const res = await app.inject({ method: 'GET', url: '/users/me/dashboard-stats' });
    expect(res.json().data.recentConversations[0].avatar).toBeNull();
    await app.close();
  });
});

describe('GET /users/me/dashboard-stats (conversation without messages)', () => {
  let app: FastifyInstance;
  beforeAll(async () => {
    const convNoMessages = { ...mockConversation, messages: [] };
    app = await buildApp('authenticated', {
      conversation: { findMany: jest.fn().mockResolvedValue([convNoMessages]) },
    });
  });
  afterAll(async () => { await app.close(); });

  it('returns 200 with null lastMessage when no messages', async () => {
    const res = await app.inject({ method: 'GET', url: '/users/me/dashboard-stats' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.data.recentConversations[0].lastMessage).toBeNull();
  });
});

describe('GET /users/me/dashboard-stats (last-message preview excludes soft-deleted)', () => {
  /**
   * #16590 — la sélection d'aperçu est désormais PRISE au bloc partagé de la
   * ligne de liste : le `where` y porte `deletedAt: null` ET l'exclusion des
   * avis de capture (#9630), et la projection y porte le bloc de protection.
   * Les trois se lisent depuis leur SOURCE, jamais retapées — une copie dans
   * le témoin dériverait comme la copie dans la route a dérivé.
   */
  it('lit l’aperçu par le bloc PARTAGÉ de la ligne de liste — where, ordre et projection', async () => {
    const app = await buildApp();
    const res = await app.inject({ method: 'GET', url: '/users/me/dashboard-stats' });
    expect(res.statusCode).toBe(200);

    const read = rowsReadOf(app.prisma, 'message') as { where: { AND: unknown[] }; select: Record<string, unknown> };
    expect(read.select).toBe(CONVERSATION_LAST_MESSAGE_PREVIEW_QUERY.select);
    expect(read.where.AND).toEqual([withoutCaptureNotices({ deletedAt: null })]);
    // Et le bloc de protection est bien dans ce que la route LIT : sans lui,
    // aucun client ne peut masquer une vue unique, un flouté ou un éphémère.
    for (const cle of ['isViewOnce', 'isBlurred', 'effectFlags', 'expiresAt', 'ephemeralDuration', 'translations', 'originalLanguage']) {
      expect(read.select[cle]).toBe(true);
    }
    await app.close();
  });
});

describe('GET /users/me/dashboard-stats (DB error)', () => {
  let app: FastifyInstance;
  beforeAll(async () => {
    app = await buildApp('authenticated', {
      participant: { findMany: jest.fn().mockRejectedValue(new Error('DB error')) },
    });
  });
  afterAll(async () => { await app.close(); });

  it('returns 500 on database error', async () => {
    const res = await app.inject({ method: 'GET', url: '/users/me/dashboard-stats' });
    expect(res.statusCode).toBe(500);
  });
});
