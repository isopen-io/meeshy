import Fastify, { FastifyInstance } from 'fastify';
import { describe, it, expect, beforeAll, beforeEach, afterAll, jest } from '@jest/globals';

// ── Module mocks (must precede all imports that reference these modules) ──────
jest.mock('../../../../utils/logger', () => ({
  logError: jest.fn(),
}));

// Bypass Zod validation so tests control request.query directly
// (and can reach the unreachable-in-prod default entityType branch)
jest.mock('../../../../validation/helpers', () => ({
  validateQuery: () => async () => {},
  validateBody: () => async () => {},
  validateParams: () => async () => {},
}));

// ── Import under test ─────────────────────────────────────────────────────────
import { systemRankingsRoutes } from '../../../../routes/admin/system-rankings';
import { CONVERSATION_RANKINGS, MESSAGE_RANKINGS, PEOPLE_RANKINGS } from '../../../../routes/admin/ranking-pipelines';
import { rankedRows } from '../../../helpers/ranked-rows';

// ── Fixture IDs ───────────────────────────────────────────────────────────────
const USER_ID = 'user001aaa';
const PART_ID = 'part001bbb';
const CONV_ID = 'conv001ccc';
const MSG_ID  = 'msg001ddd';

const mockUser = {
  id: USER_ID,
  username: 'alice',
  displayName: 'Alice Smith',
  avatar: 'https://example.com/alice.png',
  lastActiveAt: new Date('2024-03-01T10:00:00Z'),
};

const mockConvo = {
  id: CONV_ID,
  identifier: 'test-convo',
  title: 'Test Conversation',
  type: 'group',
  avatar: null,
};

// ── Mock Prisma ───────────────────────────────────────────────────────────────
const COUNTED = [
  'message', 'participant', 'reaction', 'mention', 'conversation', 'conversationShareLink', 'report', 'friendRequest',
  'callSession', 'callParticipant', 'affiliateRelation', 'trackingLink',
];
const mockPrisma: any = Object.fromEntries(
  [...COUNTED, 'user'].map((source) => [source, { aggregateRaw: jest.fn<any>(), findMany: jest.fn<any>() }]),
);
const limitOf = (call: any) => call[0].pipeline.at(-1).$limit;

function resetMocks() {
  jest.clearAllMocks();
  for (const { aggregateRaw, findMany } of Object.values<any>(mockPrisma)) {
    aggregateRaw.mockResolvedValue([]);
    findMany.mockResolvedValue([]);
  }
}

// ── App builders ──────────────────────────────────────────────────────────────
const makeAuthContext = (role = 'ADMIN') => ({
  isAuthenticated: true,
  registeredUser: { id: 'adminUser', role, username: 'admin' },
});

function buildApp(role = 'ADMIN'): FastifyInstance {
  const app = Fastify({ logger: false });
  app.decorate('prisma', mockPrisma);
  app.decorate('authenticate', async (request: any) => {
    request.authContext = makeAuthContext(role);
  });
  app.register(systemRankingsRoutes);
  return app;
}

function buildNoAuthApp(): FastifyInstance {
  const app = Fastify({ logger: false });
  app.decorate('prisma', mockPrisma);
  app.decorate('authenticate', async () => {});
  app.register(systemRankingsRoutes);
  return app;
}

// ── Injection helper ──────────────────────────────────────────────────────────
function inject(app: FastifyInstance, query: Record<string, string> = {}) {
  const qs = Object.keys(query).length
    ? '?' + Object.entries(query).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')
    : '';
  return app.inject({ method: 'GET', url: `/ranking${qs}` });
}

// ════════════════════════════════════════════════════════════════════════════
// TEST SUITES
// ════════════════════════════════════════════════════════════════════════════

describe('systemRankingsRoutes — GET /ranking', () => {

  // ── requireAdmin middleware ──────────────────────────────────────────────
  describe('requireAdmin middleware', () => {
    beforeEach(() => resetMocks());

    it('returns 401 when no authContext is set', async () => {
      const app = buildNoAuthApp();
      await app.ready();
      const res = await inject(app);
      expect(res.statusCode).toBe(401);
      const body = JSON.parse(res.body);
      expect(body.success).toBe(false);
      await app.close();
    });

    // #4157 — ANTI-TÉMOIN corrigé. MODERATOR figurait ici, dans le groupe
    // REFUSÉ, sous l'ancienne garde `canViewAnalytics`
    // (`MODERATOR.canViewAnalytics = false`). `/admin/ranking` sert un
    // palmarès NOMINATIF (username, displayName, avatar) : la question juste
    // n'est pas « ce rôle voit-il des statistiques ? » mais « ce rôle a-t-il
    // le droit de lister des UTILISATEURS ? » — `canViewUsers`, que MODERATOR
    // porte. Seul USER (aucune permission d'administration) reste refusé ici.
    it.each(['USER'])('returns 403 for role %s', async (role) => {
      const app = buildApp(role);
      await app.ready();
      const res = await inject(app);
      expect(res.statusCode).toBe(403);
      const body = JSON.parse(res.body);
      expect(body.success).toBe(false);
      await app.close();
    });

    // #4157 — LE PLUS GRAVE des écarts de la matrice (voir le commentaire de
    // `requireAdmin` dans `system-rankings.ts`) : ANALYST accédait à un
    // classement NOMINATIF de la plateforme entière (jusqu'à 100 comptes —
    // username, displayName, avatar) sans porter `canViewUsers`. Ce témoin
    // l'attestait dans le groupe ADMIS ; il rejoint désormais le refus, et
    // MODERATOR (`canViewUsers = true`) prend sa place parmi les rôles admis.
    it.each(['BIGBOSS', 'ADMIN', 'MODERATOR', 'AUDIT'])('allows access for role %s (canViewUsers, #4157)', async (role) => {
      const app = buildApp(role);
      await app.ready();
      const res = await inject(app, { entityType: 'users', criterion: 'messages_sent', period: '7d', limit: '5' });
      expect(res.statusCode).toBe(200);
      await app.close();
    });

    it('returns 403 for ANALYST — palmarès nominatif, pas de canViewUsers (#4157)', async () => {
      const app = buildApp('ANALYST');
      await app.ready();
      const res = await inject(app, { entityType: 'users', criterion: 'messages_sent', period: '7d', limit: '5' });
      expect(res.statusCode).toBe(403);
      const body = JSON.parse(res.body);
      expect(body.success).toBe(false);
      await app.close();
    });
  });

  // ── entityType routing ───────────────────────────────────────────────────
  describe('entityType routing', () => {
    let app: FastifyInstance;

    beforeAll(async () => {
      app = buildApp('ADMIN');
      await app.ready();
    });
    afterAll(() => app.close());
    beforeEach(() => resetMocks());

    it('returns 400 for unknown entityType', async () => {
      const res = await inject(app, { entityType: 'invalid_type' });
      expect(res.statusCode).toBe(400);
      expect(JSON.parse(res.body).success).toBe(false);
    });

    it('returns 200 with rankings meta for entityType=users', async () => {
      const res = await inject(app, { entityType: 'users', criterion: 'messages_sent' });
      expect(res.statusCode).toBe(200);
      const body = JSON.parse(res.body);
      expect(body.success).toBe(true);
      expect(Array.isArray(body.data.rankings)).toBe(true);
      expect(body.data.entityType).toBe('users');
      expect(body.data.criterion).toBe('messages_sent');
      expect(typeof body.data.total).toBe('number');
    });

    it('returns 200 for entityType=conversations', async () => {
      const res = await inject(app, { entityType: 'conversations', criterion: 'message_count' });
      expect(res.statusCode).toBe(200);
      expect(JSON.parse(res.body).data.entityType).toBe('conversations');
    });

    it('returns 200 for entityType=messages', async () => {
      const res = await inject(app, { entityType: 'messages', criterion: 'most_reactions' });
      expect(res.statusCode).toBe(200);
      expect(JSON.parse(res.body).data.entityType).toBe('messages');
    });

    it('returns 200 for entityType=links', async () => {
      const res = await inject(app, { entityType: 'links', criterion: 'clicks' });
      expect(res.statusCode).toBe(200);
      expect(JSON.parse(res.body).data.entityType).toBe('links');
    });

    it('returns period in response meta', async () => {
      const res = await inject(app, { entityType: 'users', criterion: 'messages_sent', period: '7d' });
      expect(JSON.parse(res.body).data.period).toBe('7d');
    });

    it('returns 500 when DB throws', async () => {
      mockPrisma.message.aggregateRaw.mockRejectedValue(new Error('Connection failed'));
      const res = await inject(app, { entityType: 'users', criterion: 'messages_sent' });
      expect(res.statusCode).toBe(500);
      expect(JSON.parse(res.body).success).toBe(false);
    });
  });

  // ── Period handling (getPeriodStartDate branches) ────────────────────────
  describe('period handling', () => {
    let app: FastifyInstance;

    beforeAll(async () => {
      app = buildApp();
      await app.ready();
    });
    afterAll(() => app.close());
    beforeEach(() => resetMocks());

    it.each(['1d', '7d', '30d', '60d', '90d', '180d', '365d', 'all'])(
      'accepts period=%s and returns 200',
      async (period) => {
        const res = await inject(app, { entityType: 'users', criterion: 'messages_sent', period });
        expect(res.statusCode).toBe(200);
      }
    );
  });

  // ── Limit clamping ───────────────────────────────────────────────────────
  describe('limit clamping', () => {
    let app: FastifyInstance;

    beforeAll(async () => {
      app = buildApp();
      await app.ready();
    });
    afterAll(() => app.close());
    beforeEach(() => resetMocks());

    it('clamps limit to 100 when given 999', async () => {
      const res = await inject(app, { entityType: 'users', criterion: 'mentions_received', limit: '999' });
      expect(res.statusCode).toBe(200);
      expect(limitOf(mockPrisma.mention.aggregateRaw.mock.calls[0])).toBe(100);
    });

    it('uses minimum limit of 1', async () => {
      const res = await inject(app, { entityType: 'users', criterion: 'messages_sent', limit: '1' });
      expect(res.statusCode).toBe(200);
    });

    it('defaults limit to 50 when not provided', async () => {
      const res = await inject(app, { entityType: 'users', criterion: 'mentions_received' });
      expect(res.statusCode).toBe(200);
      expect(limitOf(mockPrisma.mention.aggregateRaw.mock.calls[0])).toBe(50);
    });

    it('treats non-numeric limit as 50 (parseInt fallback)', async () => {
      const res = await inject(app, { entityType: 'users', criterion: 'messages_sent', limit: 'abc' });
      expect(res.statusCode).toBe(200);
    });
  });

  // ── rankUsers criteria ───────────────────────────────────────────────────
  describe('rankUsers', () => {
    let app: FastifyInstance;

    beforeAll(async () => {
      app = buildApp();
      await app.ready();
    });
    afterAll(() => app.close());
    beforeEach(() => resetMocks());

    it('messages_sent — empty DB returns empty rankings', async () => {
      const res = await inject(app, { entityType: 'users', criterion: 'messages_sent', limit: '10' });
      expect(res.statusCode).toBe(200);
      expect(JSON.parse(res.body).data.rankings).toHaveLength(0);
    });

    // Ce que chaque critère compte, son ordre et sa coupe : `rankings-on-mongod.test.ts`, sur un vrai MongoDB.
    it.each([
      [PEOPLE_RANKINGS, 'messages', 'messages_sent'],
      [PEOPLE_RANKINGS, 'reactions', 'reactions_given'],
      [PEOPLE_RANKINGS, 'conversations', 'conversations_joined'],
      [CONVERSATION_RANKINGS, 'messages', 'message_count'],
      [CONVERSATION_RANKINGS, 'members', 'member_count'],
      [MESSAGE_RANKINGS, 'reactions', 'most_reactions'],
      [MESSAGE_RANKINGS, 'replies', 'most_replies'],
    ])('l’ancien nom d’un critère compte la même chose que le nouveau (%#)', (rankings, former, current) => {
      expect(rankings[former]).toBeDefined();
      expect(rankings[former]).toBe(rankings[current]);
    });

    it('unknown criterion returns empty rankings with 200', async () => {
      const res = await inject(app, { entityType: 'users', criterion: 'no_such_criterion_xyz' });
      expect(res.statusCode).toBe(200);
      expect(JSON.parse(res.body).data.rankings).toHaveLength(0);
    });
  });

  // ── buildUserRankings edge cases ─────────────────────────────────────────
  describe('buildUserRankings — edge cases', () => {
    let app: FastifyInstance;

    beforeAll(async () => {
      app = buildApp();
      await app.ready();
    });
    afterAll(() => app.close());
    beforeEach(() => resetMocks());

    it('shows Unknown username when user is not in the map', async () => {
      mockPrisma.report.aggregateRaw.mockResolvedValue(rankedRows([['ghost-id', 9]]));
      mockPrisma.user.findMany.mockResolvedValue([]); // empty map

      const res = await inject(app, { entityType: 'users', criterion: 'reports_sent' });
      const rankings = JSON.parse(res.body).data.rankings;
      expect(rankings[0].username).toBe('Unknown');
      expect(rankings[0].displayName).toBeUndefined();
      expect(rankings[0].avatar).toBeUndefined();
    });

    it('includes lastActivity ISO string when lastActiveAt is set', async () => {
      const lastActiveAt = new Date('2024-06-01T12:00:00Z');
      mockPrisma.report.aggregateRaw.mockResolvedValue(rankedRows([[USER_ID, 1]]));
      mockPrisma.user.findMany.mockResolvedValue([{ ...mockUser, lastActiveAt }]);

      const res = await inject(app, { entityType: 'users', criterion: 'reports_sent' });
      const rankings = JSON.parse(res.body).data.rankings;
      expect(rankings[0].lastActivity).toBe(lastActiveAt.toISOString());
    });

    it('lastActivity is undefined when lastActiveAt is null', async () => {
      mockPrisma.report.aggregateRaw.mockResolvedValue(rankedRows([[USER_ID, 1]]));
      mockPrisma.user.findMany.mockResolvedValue([{ ...mockUser, lastActiveAt: null }]);

      const res = await inject(app, { entityType: 'users', criterion: 'reports_sent' });
      const rankings = JSON.parse(res.body).data.rankings;
      expect(rankings[0].lastActivity).toBeUndefined();
    });

    it('fetchUserDetails skips prisma.user.findMany when userIds is empty', async () => {
      // Aucun signalement → userIds=[] → fetchUserDetails early-returns
      const res = await inject(app, { entityType: 'users', criterion: 'reports_sent' });
      expect(res.statusCode).toBe(200);
      expect(mockPrisma.user.findMany).not.toHaveBeenCalled();
    });
  });

  // ── presence gate on user rankings (lastActivity) ──────────────────────────
  //
  // Directive produit 2026-08-25 : « les utilisateurs avec le rôle ADMIN et
  // supérieur peuvent constamment avoir l'état de présence » — `requireAdmin`
  // laisse passer AUDIT/ANALYST sur `/ranking`, qui n'ont plus le droit de voir
  // `lastActivity` (dérivé de `User.lastActiveAt`).
  describe('user rankings — presence gate (lastActivity)', () => {
    beforeEach(() => resetMocks());

    it('omits lastActivity for AUDIT even when lastActiveAt is set', async () => {
      const app = buildApp('AUDIT');
      await app.ready();
      const lastActiveAt = new Date('2024-06-01T12:00:00Z');
      mockPrisma.report.aggregateRaw.mockResolvedValue(rankedRows([[USER_ID, 1]]));
      mockPrisma.user.findMany.mockResolvedValue([{ ...mockUser, lastActiveAt }]);

      const res = await inject(app, { entityType: 'users', criterion: 'reports_sent' });
      const rankings = JSON.parse(res.body).data.rankings;
      expect(rankings[0].lastActivity).toBeUndefined();
      expect(rankings[0]).not.toHaveProperty('lastActivity');
      // Le reste du classement n'est pas emporté par le masquage.
      expect(rankings[0].username).toBe(mockUser.username);
      await app.close();
    });

    // #4157 — ANALYST n'atteint plus cette route DU TOUT (`canViewUsers =
    // false`, refusé en amont par `requireAdmin`) : le tester ici masquerait
    // un 403 sous une assertion sur un corps qui n'a pas de `data`. MODERATOR
    // le remplace — nouvellement ADMIS par ce même lot (`canViewUsers =
    // true`) et TOUJOURS masqué sur la présence (`canViewPresence = false`,
    // directive produit 2026-08-25 : « modération de contenu ≠ visibilité de
    // présence ») : c'est le couple exact que #4157 met en lumière.
    it('omits lastActivity for MODERATOR', async () => {
      const app = buildApp('MODERATOR');
      await app.ready();
      mockPrisma.report.aggregateRaw.mockResolvedValue(rankedRows([[USER_ID, 1]]));
      mockPrisma.user.findMany.mockResolvedValue([{ ...mockUser, lastActiveAt: new Date('2024-06-01T12:00:00Z') }]);

      const res = await inject(app, { entityType: 'users', criterion: 'reports_sent' });
      const rankings = JSON.parse(res.body).data.rankings;
      expect(rankings[0]).not.toHaveProperty('lastActivity');
      await app.close();
    });

    it('serves lastActivity for BIGBOSS', async () => {
      const app = buildApp('BIGBOSS');
      await app.ready();
      const lastActiveAt = new Date('2024-06-01T12:00:00Z');
      mockPrisma.report.aggregateRaw.mockResolvedValue(rankedRows([[USER_ID, 1]]));
      mockPrisma.user.findMany.mockResolvedValue([{ ...mockUser, lastActiveAt }]);

      const res = await inject(app, { entityType: 'users', criterion: 'reports_sent' });
      const rankings = JSON.parse(res.body).data.rankings;
      expect(rankings[0].lastActivity).toBe(lastActiveAt.toISOString());
      await app.close();
    });

    it('serves lastActivity for ADMIN', async () => {
      const app = buildApp('ADMIN');
      await app.ready();
      const lastActiveAt = new Date('2024-06-01T12:00:00Z');
      mockPrisma.report.aggregateRaw.mockResolvedValue(rankedRows([[USER_ID, 1]]));
      mockPrisma.user.findMany.mockResolvedValue([{ ...mockUser, lastActiveAt }]);

      const res = await inject(app, { entityType: 'users', criterion: 'reports_sent' });
      const rankings = JSON.parse(res.body).data.rankings;
      expect(rankings[0].lastActivity).toBe(lastActiveAt.toISOString());
      await app.close();
    });
  });

  // ── rankConversations criteria ────────────────────────────────────────────
  describe('rankConversations', () => {
    let app: FastifyInstance;

    beforeAll(async () => {
      app = buildApp();
      await app.ready();
    });
    afterAll(() => app.close());
    beforeEach(() => resetMocks());

    it('recent_activity — returns conversations ordered by lastMessageAt', async () => {
      const lastMessageAt = new Date('2024-06-10T09:00:00Z');
      mockPrisma.conversation.findMany.mockResolvedValue([
        { ...mockConvo, lastMessageAt },
      ]);

      const res = await inject(app, { entityType: 'conversations', criterion: 'recent_activity' });
      expect(res.statusCode).toBe(200);
      const rankings = JSON.parse(res.body).data.rankings;
      expect(rankings[0].lastActivity).toBe(lastMessageAt.toISOString());
      expect(rankings[0].count).toBe(0);
    });

    it('recent_activity — lastActivity undefined when lastMessageAt is null', async () => {
      mockPrisma.conversation.findMany.mockResolvedValue([
        { ...mockConvo, lastMessageAt: null },
      ]);

      const res = await inject(app, { entityType: 'conversations', criterion: 'recent_activity' });
      const rankings = JSON.parse(res.body).data.rankings;
      expect(rankings[0].lastActivity).toBeUndefined();
    });

    it('unknown criterion returns empty rankings', async () => {
      const res = await inject(app, { entityType: 'conversations', criterion: 'unknown_xyz' });
      expect(res.statusCode).toBe(200);
      expect(JSON.parse(res.body).data.rankings).toHaveLength(0);
    });

    it('fetchConvoDetails skips prisma when convoIds is empty', async () => {
      // Aucun message → convoIds=[] → fetchConvoDetails early-returns
      const res = await inject(app, { entityType: 'conversations', criterion: 'message_count' });
      expect(res.statusCode).toBe(200);
      expect(mockPrisma.conversation.findMany).not.toHaveBeenCalled();
    });
  });

  // ── buildConvoRankings title fallback chain ──────────────────────────────
  describe('buildConvoRankings — title fallback', () => {
    let app: FastifyInstance;

    beforeAll(async () => {
      app = buildApp();
      await app.ready();
    });
    afterAll(() => app.close());
    beforeEach(() => resetMocks());

    it('uses title when available', async () => {
      mockPrisma.message.aggregateRaw.mockResolvedValue(rankedRows([[CONV_ID, 1]]));
      mockPrisma.conversation.findMany.mockResolvedValue([{ ...mockConvo, title: 'My Group' }]);

      const res = await inject(app, { entityType: 'conversations', criterion: 'message_count' });
      expect(JSON.parse(res.body).data.rankings[0].title).toBe('My Group');
    });

    it('falls back to identifier when title is null', async () => {
      mockPrisma.message.aggregateRaw.mockResolvedValue(rankedRows([[CONV_ID, 1]]));
      mockPrisma.conversation.findMany.mockResolvedValue([{ ...mockConvo, title: null, identifier: 'my-convo' }]);

      const res = await inject(app, { entityType: 'conversations', criterion: 'message_count' });
      expect(JSON.parse(res.body).data.rankings[0].title).toBe('my-convo');
    });

    it('falls back to identifier in recent_activity when title is null', async () => {
      mockPrisma.conversation.findMany.mockResolvedValue([
        { ...mockConvo, title: null, identifier: 'conv-slug', lastMessageAt: null },
      ]);

      const res = await inject(app, { entityType: 'conversations', criterion: 'recent_activity' });
      expect(JSON.parse(res.body).data.rankings[0].title).toBe('conv-slug');
    });

    it('uses Sans titre when both title and identifier are null', async () => {
      mockPrisma.message.aggregateRaw.mockResolvedValue(rankedRows([[CONV_ID, 1]]));
      mockPrisma.conversation.findMany.mockResolvedValue([{ ...mockConvo, title: null, identifier: null }]);

      const res = await inject(app, { entityType: 'conversations', criterion: 'message_count' });
      expect(JSON.parse(res.body).data.rankings[0].title).toBe('Sans titre');
    });

    it('uses Sans titre when convo is not in the map', async () => {
      mockPrisma.message.aggregateRaw.mockResolvedValue(rankedRows([[CONV_ID, 1]]));
      mockPrisma.conversation.findMany.mockResolvedValue([]); // not in map

      const res = await inject(app, { entityType: 'conversations', criterion: 'message_count' });
      const rankings = JSON.parse(res.body).data.rankings;
      expect(rankings[0].title).toBe('Sans titre');
      expect(rankings[0].identifier).toBeUndefined();
    });
  });

  // ── rankMessages criteria ─────────────────────────────────────────────────
  describe('rankMessages', () => {
    let app: FastifyInstance;

    beforeAll(async () => {
      app = buildApp();
      await app.ready();
    });
    afterAll(() => app.close());
    beforeEach(() => resetMocks());

    const fullMockMessage = {
      id: MSG_ID,
      content: 'Hello world this is a test message body',
      messageType: 'text',
      createdAt: new Date('2024-01-01T10:00:00Z'),
      sender: {
        id: PART_ID,
        userId: USER_ID,
        displayName: 'Alice',
        avatar: null,
        user: { username: 'alice' },
      },
      conversation: { id: CONV_ID, identifier: 'conv-1', title: 'Test', type: 'direct' },
    };

    it('most_reactions — builds message ranking with sender and conversation', async () => {
      mockPrisma.reaction.aggregateRaw.mockResolvedValue(rankedRows([[MSG_ID, 20]]));
      mockPrisma.message.findMany.mockResolvedValue([fullMockMessage]);

      const res = await inject(app, { entityType: 'messages', criterion: 'most_reactions' });
      expect(res.statusCode).toBe(200);
      const rankings = JSON.parse(res.body).data.rankings;
      expect(rankings[0].count).toBe(20);
      // #8876 — le texte d'un message ne se lit que par la lecture souveraine.
      expect(rankings[0]).not.toHaveProperty('content');
      expect(rankings[0]).not.toHaveProperty('contentPreview');
      expect(res.body).not.toContain('Hello world this is a test message body');
      expect(rankings[0].sender.username).toBe('alice');
      expect(rankings[0].conversation.identifier).toBe('conv-1');
    });

    it('message not in map produces undefined sender', async () => {
      mockPrisma.reaction.aggregateRaw.mockResolvedValue(rankedRows([['unknown-msg', 1]]));
      mockPrisma.message.findMany.mockResolvedValue([]); // not in map

      const res = await inject(app, { entityType: 'messages', criterion: 'most_reactions' });
      expect(res.statusCode).toBe(200);
      const rankings = JSON.parse(res.body).data.rankings;
      expect(rankings[0].sender).toBeUndefined();
      expect(rankings[0]).not.toHaveProperty('content');
    });

    it('sender.user is null → sender.username is undefined', async () => {
      mockPrisma.reaction.aggregateRaw.mockResolvedValue(rankedRows([[MSG_ID, 3]]));
      mockPrisma.message.findMany.mockResolvedValue([{
        ...fullMockMessage,
        sender: { ...fullMockMessage.sender, user: null },
      }]);

      const res = await inject(app, { entityType: 'messages', criterion: 'most_reactions' });
      const rankings = JSON.parse(res.body).data.rankings;
      expect(rankings[0].sender.username).toBeUndefined();
    });

    it('never ASKS the database for the message text — the column is not even selected (#8876)', async () => {
      mockPrisma.reaction.aggregateRaw.mockResolvedValue(rankedRows([[MSG_ID, 1]]));
      mockPrisma.message.findMany.mockResolvedValue([{ ...fullMockMessage, content: 'A'.repeat(150) }]);

      const res = await inject(app, { entityType: 'messages', criterion: 'most_reactions' });

      const select = (mockPrisma.message.findMany.mock.calls[0][0] as { select: Record<string, unknown> }).select;
      expect(select).not.toHaveProperty('content');
      expect(res.body).not.toContain('AAAAAAAAAA');
    });

    it('unknown criterion returns empty rankings', async () => {
      const res = await inject(app, { entityType: 'messages', criterion: 'unknown_xyz' });
      expect(res.statusCode).toBe(200);
      expect(JSON.parse(res.body).data.rankings).toHaveLength(0);
    });
  });

  // ── rankLinks criteria ────────────────────────────────────────────────────
  describe('rankLinks', () => {
    let app: FastifyInstance;

    beforeAll(async () => {
      app = buildApp();
      await app.ready();
    });
    afterAll(() => app.close());
    beforeEach(() => resetMocks());

    const mockCreator = { id: USER_ID, username: 'alice', displayName: 'Alice', avatar: null };

    const baseTrackingLink = {
      id: 'link1',
      token: 'abc123',
      originalUrl: 'https://example.com',
      totalClicks: 100,
      uniqueClicks: 80,
      createdAt: new Date('2024-01-01T00:00:00Z'),
      creator: mockCreator,
    };

    it('tracking_links_most_visited / clicks — ordered by totalClicks', async () => {
      mockPrisma.trackingLink.findMany.mockResolvedValue([baseTrackingLink]);

      const res = await inject(app, { entityType: 'links', criterion: 'clicks' });
      expect(res.statusCode).toBe(200);
      const rankings = JSON.parse(res.body).data.rankings;
      expect(rankings[0].totalClicks).toBe(100);
      expect(rankings[0].count).toBe(100);
      expect(rankings[0].creator.username).toBe('alice');
      expect(rankings[0].createdAt).toBe(baseTrackingLink.createdAt.toISOString());
    });

    it('tracking_links_most_visited (named alias)', async () => {
      mockPrisma.trackingLink.findMany.mockResolvedValue([]);
      const res = await inject(app, { entityType: 'links', criterion: 'tracking_links_most_visited' });
      expect(res.statusCode).toBe(200);
    });

    it('tracking_links_most_unique — ordered by uniqueClicks', async () => {
      mockPrisma.trackingLink.findMany.mockResolvedValue([baseTrackingLink]);

      const res = await inject(app, { entityType: 'links', criterion: 'tracking_links_most_unique' });
      expect(res.statusCode).toBe(200);
      const rankings = JSON.parse(res.body).data.rankings;
      expect(rankings[0].uniqueClicks).toBe(80);
      expect(rankings[0].count).toBe(80);
    });

    it('share_links_most_used / uses — ordered by currentUses', async () => {
      const mockShareLink = {
        id: 'sl1',
        linkId: 'link-abc',
        identifier: 'share-1',
        name: 'My Share Link',
        currentUses: 42,
        maxUses: 100,
        createdAt: new Date('2024-01-01T00:00:00Z'),
        creator: mockCreator,
        conversation: { id: CONV_ID, identifier: 'conv-1', title: 'Test', type: 'group' },
      };
      mockPrisma.conversationShareLink.findMany.mockResolvedValue([mockShareLink]);

      const res = await inject(app, { entityType: 'links', criterion: 'uses' });
      expect(res.statusCode).toBe(200);
      const rankings = JSON.parse(res.body).data.rankings;
      expect(rankings[0].currentUses).toBe(42);
      expect(rankings[0].name).toBe('My Share Link');
      expect(rankings[0].count).toBe(42);
    });

    it('share_links_most_used (named alias)', async () => {
      const res = await inject(app, { entityType: 'links', criterion: 'share_links_most_used' });
      expect(res.statusCode).toBe(200);
    });

    it.each(['uses', 'share_links_most_unique_sessions'])(
      'share links (%s) — never read nor serve a join key, and a nameless link has name null, not its secret (#8876)',
      async (criterion) => {
        mockPrisma.conversationShareLink.findMany.mockResolvedValue([{
          id: 'sl2', linkId: 'mshy_SECRETLINKID', identifier: 'mshy_SECRETIDENT', name: null,
          currentUses: 5, currentUniqueSessions: 4, maxUses: null, createdAt: null, creator: null, conversation: null,
        }]);

        const res = await inject(app, { entityType: 'links', criterion });

        const select = (mockPrisma.conversationShareLink.findMany.mock.calls[0][0] as { select: Record<string, unknown> }).select;
        expect(select).not.toHaveProperty('linkId');
        expect(select).not.toHaveProperty('identifier');
        expect(JSON.parse(res.body).data.rankings[0].name).toBeNull();
        expect(res.body).not.toMatch(/SECRETLINKID|SECRETIDENT/);
      }
    );

    it('share_links_most_unique_sessions — ordered by currentUniqueSessions', async () => {
      const mockShareLink = {
        id: 'sl4', linkId: 'link-unique', identifier: 'share-unique',
        name: 'Unique Sessions Link', currentUses: 20, currentUniqueSessions: 15,
        maxUses: null, createdAt: new Date('2024-01-01T00:00:00Z'),
        creator: mockCreator,
        conversation: { id: CONV_ID, identifier: 'conv-1', title: 'Test', type: 'group' },
      };
      mockPrisma.conversationShareLink.findMany.mockResolvedValue([mockShareLink]);

      const res = await inject(app, { entityType: 'links', criterion: 'share_links_most_unique_sessions' });
      expect(res.statusCode).toBe(200);
      const rankings = JSON.parse(res.body).data.rankings;
      expect(rankings[0].currentUniqueSessions).toBe(15);
      expect(rankings[0].count).toBe(15);
    });

    it('unknown criterion returns empty rankings', async () => {
      const res = await inject(app, { entityType: 'links', criterion: 'unknown_xyz' });
      expect(res.statusCode).toBe(200);
      expect(JSON.parse(res.body).data.rankings).toHaveLength(0);
    });
  });

  // ── DB error paths → 500 ─────────────────────────────────────────────────
  describe('DB errors produce 500', () => {
    let app: FastifyInstance;

    beforeAll(async () => {
      app = buildApp();
      await app.ready();
    });
    afterAll(() => app.close());
    beforeEach(() => resetMocks());

    it('prisma throws in rankUsers → 500', async () => {
      mockPrisma.message.aggregateRaw.mockRejectedValue(new Error('DB failure'));
      const res = await inject(app, { entityType: 'users', criterion: 'messages_sent' });
      expect(res.statusCode).toBe(500);
    });

    it('prisma throws in rankConversations → 500', async () => {
      mockPrisma.participant.aggregateRaw.mockRejectedValue(new Error('DB failure'));
      const res = await inject(app, { entityType: 'conversations', criterion: 'member_count' });
      expect(res.statusCode).toBe(500);
    });

    it('prisma throws in rankMessages → 500', async () => {
      mockPrisma.reaction.aggregateRaw.mockRejectedValue(new Error('DB failure'));
      const res = await inject(app, { entityType: 'messages', criterion: 'most_reactions' });
      expect(res.statusCode).toBe(500);
    });

    it('prisma throws in rankLinks → 500', async () => {
      mockPrisma.trackingLink.findMany.mockRejectedValue(new Error('DB failure'));
      const res = await inject(app, { entityType: 'links', criterion: 'clicks' });
      expect(res.statusCode).toBe(500);
    });
  });

  // ── criterion || fallback branches (empty criterion string) ──────────────
  describe('criterion default fallbacks (empty string triggers || default)', () => {
    let app: FastifyInstance;

    beforeAll(async () => {
      app = buildApp();
      await app.ready();
    });
    afterAll(() => app.close());
    beforeEach(() => resetMocks());

    it('users: empty criterion falls back to messages_sent', async () => {
      // criterion='' → falsy → uses 'messages_sent' fallback
      const res = await inject(app, { entityType: 'users', criterion: '' });
      expect(res.statusCode).toBe(200);
      // messages_sent compte les messages
      expect(mockPrisma.message.aggregateRaw).toHaveBeenCalled();
    });

    it('conversations: empty criterion falls back to message_count', async () => {
      const res = await inject(app, { entityType: 'conversations', criterion: '' });
      expect(res.statusCode).toBe(200);
      expect(mockPrisma.message.aggregateRaw).toHaveBeenCalled();
    });

    it('messages: empty criterion falls back to most_reactions', async () => {
      const res = await inject(app, { entityType: 'messages', criterion: '' });
      expect(res.statusCode).toBe(200);
      expect(mockPrisma.reaction.aggregateRaw).toHaveBeenCalled();
    });

    it('links: empty criterion falls back to tracking_links_most_visited', async () => {
      const res = await inject(app, { entityType: 'links', criterion: '' });
      expect(res.statusCode).toBe(200);
      expect(mockPrisma.trackingLink.findMany).toHaveBeenCalled();
    });
  });

  // ── period='all' → startDate=null → no date filter ──────────────────────
  describe('period=all (startDate=null) branches', () => {
    let app: FastifyInstance;

    beforeAll(async () => {
      app = buildApp();
      await app.ready();
    });
    afterAll(() => app.close());
    beforeEach(() => resetMocks());

    it('recent_activity with period=all passes empty where clause', async () => {
      mockPrisma.conversation.findMany.mockResolvedValue([
        { ...mockConvo, lastMessageAt: new Date('2024-01-01') },
      ]);

      const res = await inject(app, {
        entityType: 'conversations',
        criterion: 'recent_activity',
        period: 'all',
      });
      expect(res.statusCode).toBe(200);
      // With startDate=null, conversation.findMany is called with empty where {}
      const call = mockPrisma.conversation.findMany.mock.calls[0][0];
      expect(call.where).toEqual({});
    });

    it('reactions_received with period=all passes empty dateWhere', async () => {
      // Covers dateWhere(startDate) false branch (startDate=null → {})
      const res = await inject(app, {
        entityType: 'users',
        criterion: 'reactions_received',
        period: 'all',
      });
      expect(res.statusCode).toBe(200);
      const [{ pipeline }] = mockPrisma.reaction.aggregateRaw.mock.calls[0];
      expect(JSON.stringify(pipeline)).not.toContain('createdAt');
    });
  });
});
