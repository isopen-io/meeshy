/**
 * C21 (#26660, #26647) — `GET /sync?conversationRow=list&windows=N` joint les fenêtres des fils changés.
 *
 * Les deux routes répondent ici pour de vrai, chacune à travers son schéma : la fenêtre jointe se compare à celle que
 * `GET /conversations/:id/messages` sert au même lecteur, et son curseur de remise avance de la même façon.
 *
 * @jest-environment node
 */
import { afterEach, beforeEach, describe, it, expect, jest } from '@jest/globals';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';

const READER = '507f1f77bcf86cd799439000';
const PEER = '507f1f77bcf86cd799439001';
const threadId = (n: number) => `507f1f77bcf86cd799439a${n.toString(16).padStart(2, '0')}`;
const SINCE = '2026-12-01T00:00:00.000Z';

jest.mock('../../../middleware/auth', () => ({
  createUnifiedAuthMiddleware: () => async (req: FastifyRequest) => {
    (req as unknown as { authContext: unknown }).authContext = mockAuth(req);
  },
}));
const mockAuth = (req: FastifyRequest) => ({
  type: 'registered', isAuthenticated: req.headers.authorization === 'Bearer reader', isAnonymous: false, userId: READER,
  registeredUser: { id: READER, role: 'USER', systemLanguage: 'fr' },
});
jest.mock('../../../utils/rate-limiter.js', () => ({
  ...(jest.requireActual('../../../utils/rate-limiter.js') as object),
  createCustomRateLimiter: () => ({ middleware: () => async () => undefined }),
}));
jest.mock('../../../services/messaging/captureNoticeVisibility', () => ({
  ...(jest.requireActual('../../../services/messaging/captureNoticeVisibility') as object),
  hidingServedTo: async (_prisma: unknown, params: { hiding: unknown }) => params.hiding,
  hidingServedToReader: async (_prisma: unknown, params: { hiding: unknown }) => params.hiding,
}));
jest.mock('../../../utils/conversation-id-cache', () => ({ resolveConversationId: async (_prisma: unknown, id: string) => id }));

const mockMayRead = jest.fn<(...args: any[]) => Promise<boolean>>();
jest.mock('../../../routes/conversations/utils/access-control', () =>
  (jest.requireActual('../../helpers/acces-conversation-double') as any).doubleAccesConversation(
    jest.requireActual('../../../routes/conversations/utils/access-control'),
    (...args: unknown[]) => mockMayRead(...args)));

const mockReceived = jest.fn<(...args: any[]) => Promise<number>>();
let mockReadCount = 1;
jest.mock('../../../services/MessageReadStatusService', () => ({
  ...(jest.requireActual('../../../services/MessageReadStatusService') as object),
  MessageReadStatusService: jest.fn().mockImplementation(() => ({
    getConversationReadStatuses: async (_conversation: string, ids: readonly string[]) =>
      new Map(ids.map((id) => [id, { totalMembers: 2, receivedCount: 2, readCount: mockReadCount, deliveredToAllAt: null, readByAllAt: null }])),
    markMessagesAsReceived: (...args: unknown[]) => mockReceived(...args),
  })),
}));
jest.mock('../../../services/MentionService', () => ({ resolveMentionedUsers: jest.fn(async () => []) }));
jest.mock('../../../services/message-translation/MessageTranslationService', () => ({ MessageTranslationService: jest.fn() }));
jest.mock('../../../services/messaging/MessagingService', () => ({ MessagingService: jest.fn() }));
jest.mock('../../../services/TrackingLinkService', () => ({ TrackingLinkService: jest.fn() }));
jest.mock('../../../services/attachments', () => ({ AttachmentService: jest.fn() }));
jest.mock('../../../services/PrivacyPreferencesService', () => ({ PrivacyPreferencesService: jest.fn() }));

/** Les lignes de la page : ce que la liste rend est tenu ailleurs (`sync-list-row-26660`). */
const mockChanged = jest.fn<() => { added: any[]; modified: any[] }>();
jest.mock('../../../routes/sync/conversations', () => ({
  ...(jest.requireActual('../../../routes/sync/conversations') as object),
  syncConversations: async ({ listRow }: { listRow?: unknown }) => ({
    ...mockChanged(), deleted: [], truncated: false, nextCursor: null, ...(listRow ? { row: 'list' } : {}),
  }),
}));

import { registerMessagesRoutes } from '../../../routes/conversations/messages';
import { syncRoutes } from '../../../routes/sync';
import { MAX_WINDOWS } from '../../../routes/sync/thread-windows';
import { SYNC_MAX_PAGE_BYTES } from '../../../routes/sync/budget';

const row = (n: number) => ({ id: threadId(n), title: `Fil ${n}`, lastMessageAt: new Date(Date.UTC(2026, 11, 20, 10, n)) });

const messageOf = (conversationId: string, content: string) => ({
  id: `${conversationId.slice(0, 20)}ff${conversationId.slice(-2)}`, conversationId, senderId: '507f1f77bcf86cd7994390a1', content,
  originalLanguage: 'fr', messageType: 'text', messageSource: 'user',
  createdAt: new Date('2026-12-20T08:00:00Z'), updatedAt: new Date('2026-12-20T08:00:00Z'),
  attachments: [], validatedMentions: null, reactionSummary: null, reactionCount: 0, _count: { attachments: 0 },
  sender: {
    id: '507f1f77bcf86cd7994390a1', userId: PEER, displayName: 'Bob', avatar: null, type: 'user', role: 'member', language: 'fr',
    user: { id: PEER, username: 'bob', displayName: 'Bob', avatar: null, equippedAvatarRing: null },
  },
});

/** La remise part sans être attendue par la réponse. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 50));

const PREFIX = '/api/v1';
const opened: FastifyInstance[] = [];

async function gateway({ content = 'Bonjour' }: { content?: string } = {}) {
  const threadReads: string[] = [];
  const state = { content };
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  const conversationIn = (where: any): string => JSON.stringify(where).match(/507f1f77bcf86cd799439a[0-9a-f]{2}/)?.[0] ?? '';
  const prisma = {
    participant: { findFirst: jest.fn(async ({ where }: any) => ({ id: `siege-${conversationIn(where)}`, userId: READER, joinedAt: new Date('2026-01-01T00:00:00Z'), isActive: true })), findMany: jest.fn(async () => []) },
    message: {
      count: jest.fn(async () => 1),
      findFirst: jest.fn(async () => ({ createdAt: new Date('2026-12-20T08:00:00Z') })),
      findMany: jest.fn(async ({ where }: any) => {
        const id = conversationIn(where);
        return id ? [messageOf(id, state.content)] : [];
      }),
    },
    user: { findFirst: jest.fn(async () => null), findMany: jest.fn(async () => []) },
    userEventSeq: { findUnique: jest.fn(async () => null) },
  };
  app.decorate('prisma', prisma as never);
  app.decorate('redis', null as never);
  app.decorate('socketIOHandler', { getManager: () => null } as never);
  app.decorate('notificationService', null as never);
  app.addHook('onRequest', async (req) => {
    if (req.url.includes('/messages')) threadReads.push(req.url);
  });
  const auth = async (req: FastifyRequest) => {
    (req as unknown as { authContext: unknown }).authContext = mockAuth(req);
  };
  await app.register(async (scope) => {
    registerMessagesRoutes(scope, prisma as never, {} as never, auth as never, auth as never);
    await scope.register(syncRoutes);
  }, { prefix: PREFIX });
  await app.ready();
  opened.push(app);
  const get = (url: string, headers: Record<string, string> = {}) =>
    app.inject({ method: 'GET', url: `${PREFIX}${url}`, headers: { authorization: 'Bearer reader', ...headers } });
  return { get, threadReads, state };
}

const DELTA = `/sync?collections=conversations&since=${SINCE}&conversationRow=list`;
const unit = (n: number, limit = 30) => `/conversations/${threadId(n)}/messages?limit=${limit}&offset=0&total=false`;

beforeEach(() => {
  mockReadCount = 1;
  mockMayRead.mockReset().mockResolvedValue(true);
  mockReceived.mockReset().mockResolvedValue(0);
  mockChanged.mockReturnValue({ added: [row(1)], modified: [row(2)] });
});
afterEach(async () => {
  await Promise.all(opened.splice(0).map((app) => app.close()));
});

describe('C21 — les fenêtres jointes au rattrapage', () => {
  it('chaque fenêtre est, champ pour champ, celle de GET /conversations/:id/messages, avec son ETag', async () => {
    const { get } = await gateway();
    const { windows } = (await get(`${DELTA}&windows=30`)).json().data;

    expect(Object.keys(windows).sort()).toEqual([threadId(1), threadId(2)]);
    for (const n of [1, 2]) {
      const alone = await get(unit(n));
      const { etag, ...body } = windows[threadId(n)];
      expect(alone.json().data).toHaveLength(1);
      expect(body).toEqual(alone.json());
      expect(etag).toBe(alone.headers.etag);
    }
  });

  it('elle passe la taille et les langues demandées', async () => {
    const { get, threadReads } = await gateway();
    await get(`${DELTA}&windows=12&languages=fr,en`);
    for (const url of threadReads) {
      const query = new URL(url, 'http://gateway').searchParams;
      expect([query.get('limit'), query.get('languages'), query.get('total')]).toEqual(['12', 'fr,en', 'false']);
    }
    expect(threadReads).toHaveLength(2);
  });

  it('sous `identity-ref-messages`, l’expéditeur y part réduit, comme par la route du fil', async () => {
    const { get } = await gateway();
    const headers = { 'x-meeshy-capabilities': 'identity-ref-messages' };
    const alone = (await get(unit(1), headers)).json().data[0].sender;
    const joined = (await get(`${DELTA}&windows=30`, headers)).json().data.windows[threadId(1)].data[0].sender;
    const whole = (await get(unit(1))).json().data[0].sender;

    expect(joined).toEqual(alone);
    expect(joined).toMatchObject({ userId: PEER, identityVersion: whole.identityVersion });
    expect(joined).not.toHaveProperty('username');
    expect(whole).toMatchObject({ username: 'bob', displayName: 'Bob' });
  });

  it('elle fait avancer la remise exactement comme la lecture du fil', async () => {
    const { get } = await gateway();
    await get(unit(1));
    await settled();
    const [alone] = mockReceived.mock.calls;
    mockReceived.mockClear();
    await get(`${DELTA}&windows=30`);
    await settled();
    expect(alone).toBeDefined();
    expect(mockReceived.mock.calls).toHaveLength(2);
    expect(mockReceived.mock.calls).toContainEqual(alone);
  });

  it('un fil que la route refuse est absent, et sans remise : la page reste servie', async () => {
    mockMayRead.mockImplementation(async (...args) => !args.includes(threadId(2)));
    const { get } = await gateway();
    const res = await get(`${DELTA}&windows=30`);
    expect(res.statusCode).toBe(200);
    expect(Object.keys(res.json().data.windows)).toEqual([threadId(1)]);
    await settled();
    expect(mockReceived.mock.calls).toHaveLength(1);
  });

  it('elle joint les fils les plus récents, dans la limite prévue', async () => {
    mockChanged.mockReturnValue({ added: [], modified: Array.from({ length: MAX_WINDOWS + 3 }, (_, n) => row(n)) });
    const { get } = await gateway();
    const { windows, collections } = (await get(`${DELTA}&windows=30`)).json().data;
    expect(Object.keys(windows).sort()).toEqual(Array.from({ length: MAX_WINDOWS }, (_, n) => threadId(n + 3)));
    expect(collections.conversations.modified).toHaveLength(MAX_WINDOWS + 3);
  });

  it('le poids atteint, elle cesse de lire : aucun fil lu n’est tu, aucun fil tu n’est lu', async () => {
    mockChanged.mockReturnValue({ added: [], modified: Array.from({ length: MAX_WINDOWS }, (_, n) => row(n)) });
    const { get, threadReads } = await gateway({ content: 'x'.repeat(SYNC_MAX_PAGE_BYTES / 4) });
    const { windows } = (await get(`${DELTA}&windows=30`)).json().data;
    expect(Object.keys(windows).length).toBeGreaterThan(0);
    expect(Object.keys(windows).length).toBeLessThan(MAX_WINDOWS);
    expect(threadReads).toHaveLength(Object.keys(windows).length);
    await settled();
    expect(mockReceived.mock.calls).toHaveLength(Object.keys(windows).length);
  });
});

describe('C21 — la page se revalide avec ses fenêtres', () => {
  const RECEIPTS = { 'x-meeshy-capabilities': 'live-receipts' };

  it('rien n’a changé, ou des accusés seuls sous `live-receipts` : 304', async () => {
    const { get } = await gateway();
    const first = await get(`${DELTA}&windows=30`, RECEIPTS);
    mockReadCount = 2;
    const second = await get(`${DELTA}&windows=30`, { ...RECEIPTS, 'if-none-match': String(first.headers.etag) });
    expect(second.statusCode).toBe(304);
    expect(first.headers.etag).toMatch(/^W\//);
  });

  it('sans `live-receipts`, un accusé rend la page neuve', async () => {
    const { get } = await gateway();
    const first = await get(`${DELTA}&windows=30`);
    mockReadCount = 2;
    expect((await get(`${DELTA}&windows=30`, { 'if-none-match': String(first.headers.etag) })).statusCode).toBe(200);
  });

  it('un message modifié rend la page neuve, avec son texte', async () => {
    const { get, state } = await gateway();
    const first = await get(`${DELTA}&windows=30`, RECEIPTS);
    state.content = 'Bonsoir';
    const second = await get(`${DELTA}&windows=30`, { ...RECEIPTS, 'if-none-match': String(first.headers.etag) });
    expect(second.statusCode).toBe(200);
    expect(second.json().data.windows[threadId(1)].data[0].content).toBe('Bonsoir');
  });
});

describe('C21 — sans la demande, rien ne change', () => {
  it.each([
    ['sans `windows`', DELTA],
    ['sans la ligne de liste', `/sync?collections=conversations&since=${SINCE}&windows=30`],
  ])('%s : ni fenêtre, ni lecture de fil, ni remise', async (_label, url) => {
    const { get, threadReads } = await gateway();
    const res = await get(url);
    expect(res.statusCode).toBe(200);
    expect(res.json().data).not.toHaveProperty('windows');
    expect(threadReads).toEqual([]);
    expect(mockReceived).not.toHaveBeenCalled();
    expect(res.headers.etag).toMatch(/^"/);
  });

  it('au-delà de trente messages, la demande est refusée', async () => {
    const { get } = await gateway();
    expect((await get(`${DELTA}&windows=31`)).statusCode).toBe(400);
  });
});
