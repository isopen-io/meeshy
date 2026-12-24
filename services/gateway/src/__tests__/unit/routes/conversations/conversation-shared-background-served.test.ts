/**
 * #26356 — le fond COMMUN sort par toutes les portes qui servent une conversation :
 * la liste, le détail, le rattrapage `/sync`, et le tête-à-tête rouvert. Partout la
 * même lecture tolérante : ce que cette passerelle ne connaît pas se sert `null`, un
 * champ de trop ne sort pas.
 *
 * Les doubles rendent ce que le `select` DEMANDE : une porte qui oublierait la colonne
 * la servirait absente ici comme en base.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import Fastify, { type FastifyRequest } from 'fastify';
import type { PrismaClient } from '@meeshy/shared/prisma/client';

const ME = '507f1f77bcf86cd799439001';
const PEER = '507f1f77bcf86cd799439002';
const CONV_ID = '507f1f77bcf86cd7994390bb';

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: jest.fn(() => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() })) },
}));
jest.mock('../../../../utils/conversation-id-cache', () => ({
  resolveConversationId: async () => '507f1f77bcf86cd7994390bb',
  invalidateConversationIdCache: jest.fn(),
}));
jest.mock('../../../../routes/conversations/utils/access-control', () => ({
  ...(jest.requireActual('../../../../routes/conversations/utils/access-control') as object),
  canAccessConversation: async () => true,
  resolveCallerParticipant: async () => ({ id: 'p-me', role: 'member' }),
}));
jest.mock('../../../../services/PresenceVisibilityService', () => ({
  getPresenceVisibilityService: () => ({ resolveForTargets: async () => new Map() }),
}));
jest.mock('../../../../services/MessageReadStatusService', () => ({
  MessageReadStatusService: class {
    async getUnreadCount() { return 0; }
    async getUnreadCountsForUser() { return new Map(); }
  },
}));
jest.mock('../../../../services/ConversationBridgeService', () => ({
  ConversationBridgeService: class {
    async buildBridgeData() { return new Map(); }
  },
}));
jest.mock('../../../../services/messaging/messageRequests', () => ({
  ...(jest.requireActual('../../../../services/messaging/messageRequests') as object),
  decideDirectOpening: async () => ({ kind: 'direct' }),
  decideOpenings: async () => new Map(),
}));
jest.mock('../../../../services/EncryptionService', () => ({
  getEncryptionService: async () => ({ activationKeyId: async () => 'server-key' }),
}));
jest.mock('../../../../middleware/auth', () => ({
  ...(jest.requireActual('../../../../middleware/auth') as object),
  createUnifiedAuthMiddleware: () => async (request: FastifyRequest) => {
    (request as unknown as Record<string, unknown>).authContext = { type: 'user', userId: '507f1f77bcf86cd799439001' };
  },
}));
jest.mock('../../../../utils/rate-limiter.js', () => ({
  ...(jest.requireActual('../../../../utils/rate-limiter.js') as object),
  createCustomRateLimiter: () => ({ middleware: () => async () => undefined }),
}));

const user = (id: string) => ({ id, username: id.slice(-4), displayName: id.slice(-4), avatar: null, banner: null, isOnline: false, lastActiveAt: null });
const participant = (id: string, userId: string, role = 'member') => ({
  id, conversationId: CONV_ID, userId, type: 'user', displayName: userId.slice(-4), avatar: null, role, language: 'fr', nickname: null,
  joinedAt: new Date('2026-01-01T00:00:00Z'), isActive: true, bannedAt: null, isOnline: false, lastActiveAt: null, user: user(userId),
});

const row = (type: string, sharedBackground: unknown) => ({
  id: CONV_ID, identifier: 'mshy_fond', type, title: 'Le fil', description: null, avatar: null, banner: null, communityId: null, community: null,
  isActive: true, closedAt: null, deletedAt: null, memberCount: 2, createdAt: new Date('2026-06-01T10:00:00Z'), updatedAt: new Date('2026-08-01T10:00:00Z'),
  lastMessageAt: new Date('2026-08-01T10:00:00Z'), lastActivityAt: null, firstMessageSentAt: new Date('2026-06-01T10:05:00Z'),
  defaultWriteRole: 'everyone', isAnnouncementChannel: false, slowModeSeconds: 0, messageLifetimeSeconds: null, autoTranslateEnabled: true,
  encryptionMode: null, encryptionProtocol: null, sharedBackground,
  participants: [participant('p-me', ME, 'creator'), participant('p-peer', PEER)], userPreferences: [], messages: [], _count: { participants: 2 },
});

type Row = Readonly<Record<string, unknown>>;
type Select = Readonly<Record<string, unknown>>;

const selected = (source: Row, select: Select | undefined): Row =>
  select === undefined ? source : Object.fromEntries(Object.keys(select).filter((key) => select[key]).map((key) => [key, source[key]]));

function world(type: string, stored: unknown) {
  const source = row(type, stored);
  const one = jest.fn(async (args: { select?: Select; where?: Row }) => (args.where?.identifier === undefined ? selected(source, args.select) : null));
  const many = jest.fn(async (args: { select?: Select }) => [selected(source, args.select)]);
  const none = async () => [];
  return {
    conversation: { findFirst: one, findUnique: one, findMany: many, count: async () => 1, updateMany: async () => ({ count: 0 }) },
    participant: { findMany: async (args: { where?: Row }) => (args.where?.OR ? [] : [{ id: 'p-me', conversationId: CONV_ID }]), findFirst: async () => null },
    conversationReadCursor: { findMany: none },
    reaction: { findMany: none },
    message: { findMany: none },
    userMessageDeletion: { findMany: none },
    userConversationPreferences: { findMany: none },
    conversationShareLink: { findMany: none },
    userEventSeq: { findUnique: async () => null },
    userBlock: { findFirst: async () => null },
    user: { findUnique: async () => ({ birthDate: null }), findFirst: async () => null, findMany: async () => [user(ME), user(PEER)] },
  };
}

type Request = { readonly method: 'GET' | 'POST'; readonly url: string; readonly payload?: Record<string, unknown> };
type Door = { readonly name: string; readonly type: string; readonly request: Request; readonly rowOf: (body: any) => Row };

const LIST: Door = { name: 'GET /conversations', type: 'group', request: { method: 'GET', url: '/conversations' }, rowOf: (body) => body.data[0] };
const DETAIL: Door = { name: 'GET /conversations/:id', type: 'group', request: { method: 'GET', url: `/conversations/${CONV_ID}` }, rowOf: (body) => body.data };
const SYNC: Door = {
  name: 'GET /sync', type: 'group',
  request: { method: 'GET', url: '/sync?since=2026-07-01T00:00:00.000Z&collections=conversations' },
  rowOf: (body) => body.data.collections.conversations.modified[0],
};
const REOPENED: Door = {
  name: 'POST /conversations, un tête-à-tête rouvert', type: 'direct',
  request: { method: 'POST', url: '/conversations', payload: { type: 'direct', participantIds: [PEER] } }, rowOf: (body) => body.data,
};

async function open(door: Door, stored: unknown, query = '') {
  const prisma = world(door.type, stored);
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  const auth = async (request: FastifyRequest) => {
    (request as unknown as Record<string, unknown>).authContext = {
      type: 'user', isAuthenticated: true, isAnonymous: false, userId: ME, registeredUser: { id: ME, role: 'USER' }, hasFullAccess: true,
    };
  };
  app.decorate('prisma', prisma as never);
  app.decorate('redis', null as never);
  app.decorate('notificationService', { markConversationNotificationsAsRead: async () => undefined } as never);
  app.decorate('presenceChecker', undefined as never);
  const { registerCoreRoutes } = await import('../../../../routes/conversations/core');
  const { syncRoutes } = await import('../../../../routes/sync');
  registerCoreRoutes(app, prisma as unknown as PrismaClient, auth, auth);
  await app.register(syncRoutes);
  await app.ready();
  const res = await app.inject({ ...door.request, url: `${door.request.url}${query}`, headers: { authorization: 'Bearer x' } });
  await app.close();
  return { status: res.statusCode, served: door.rowOf(res.json()), prisma };
}

const shared = (background: unknown) => ({ v: 1, background });

describe.each([LIST, DETAIL, SYNC, REOPENED].map((door) => [door.name, door] as const))('%s sert le fond commun (#26356)', (_name, door) => {
  beforeEach(() => jest.clearAllMocks());

  it.each([
    ['une couleur', shared({ kind: 'solid', color: 'lagon' })],
    ['un modèle', shared({ kind: 'design', pack: 'heritages', design: 'zellige' })],
    ['une vidéo, avec son voile et son flou', shared({ kind: 'video', attachmentId: '65f0a1b2c3d4e5f607182930', veil: 0.3, blur: 8 })],
  ])('%s, telle quelle', async (_label, stored) => {
    const { status, served } = await open(door, stored);
    expect(status).toBe(200);
    expect(served.sharedBackground).toEqual(stored);
  });

  it.each([
    ['aucun', null],
    ['un fond d’une passerelle plus récente', shared({ kind: 'hologram', depth: 3 })],
    ['un fond illisible', 'lagon'],
  ])('%s : null, présent', async (_label, stored) => {
    const { status, served } = await open(door, stored);
    expect(status).toBe(200);
    expect(served).toHaveProperty('sharedBackground', null);
  });

  it('ce qu’elle ne connaît pas ne sort pas à côté', async () => {
    const { served } = await open(door, { ...shared({ kind: 'solid', color: 'lagon', grain: 2 }), by: ME });
    expect(served.sharedBackground).toEqual(shared({ kind: 'solid', color: 'lagon' }));
  });
});

describe('`?fields=` décide du fond commun comme du reste (#26356)', () => {
  it.each([
    ['le détail', DETAIL, '?fields='],
    ['le rattrapage', SYNC, '&fields=conversations.'],
  ] as const)('%s ne le lit ni ne le sert quand on ne le demande pas, et le sert quand on le demande', async (_label, door, prefix) => {
    const stored = shared({ kind: 'solid', color: 'lagon' });
    const asked = await open(door, stored, `${prefix}sharedBackground`);
    expect(asked.status).toBe(200);
    expect(asked.served.sharedBackground).toEqual(stored);

    const unasked = await open(door, stored, `${prefix}title`);
    expect(unasked.status).toBe(200);
    expect(unasked.served).not.toHaveProperty('sharedBackground');
  });
});
