/**
 * #26042 — une ligne née masquée ne se devine sur AUCUNE lecture de liste. Le vrai écrivain d'un Bring tenu dans le
 * silence écrit dans un magasin en mémoire, puis les vraies routes le relisent : chez qui a bloqué, chaque réponse est
 * la même qu'avant ; chez l'auteur, la conversation tient son rang. Les doubles ÉVALUENT les `where`.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import Fastify, { type FastifyRequest } from 'fastify';
import { matchesMongoWhere, type MongoDocument } from '../../helpers/mongo-where';
import { moteurDeRang, type RequeteTriee } from '../../helpers/list-rank-engine';

const AUTHOR = '507f1f77bcf86cd799439011';
const BLOCKER = '507f1f77bcf86cd799439012';
const DIRECT = '507f1f77bcf86cd799439a01';
const SILENT = '507f1f77bcf86cd799439a02';
const OTHERS = ['507f1f77bcf86cd799439a03', '507f1f77bcf86cd799439a04', '507f1f77bcf86cd799439a05'];
const AT = (h: number) => new Date(Date.UTC(2026, 11, 22, h));
const NOW = AT(20);

let viewer = BLOCKER;
const signIn = async (req: FastifyRequest) => {
  Object.assign(req, { authContext: { type: 'user', isAuthenticated: true, isAnonymous: false, hasFullAccess: true, userId: viewer, registeredUser: { id: viewer, role: 'USER' } } });
};

jest.mock('../../../utils/logger-enhanced', () => {
  const quiet = { error: jest.fn(), info: jest.fn(), warn: jest.fn(), debug: jest.fn() };
  return { enhancedLogger: { ...quiet, child: () => quiet } };
});
jest.mock('../../../middleware/auth', () => ({
  ...(jest.requireActual('../../../middleware/auth') as object),
  createUnifiedAuthMiddleware: () => signIn,
}));
jest.mock('../../../utils/rate-limiter.js', () => ({
  ...(jest.requireActual('../../../utils/rate-limiter.js') as object),
  createCustomRateLimiter: () => ({ middleware: () => async () => undefined }),
}));
jest.mock('../../../services/PresenceVisibilityService', () => ({ getPresenceVisibilityService: () => ({ resolveForTargets: async () => new Map() }) }));
jest.mock('../../../services/MessageReadStatusService', () => ({ MessageReadStatusService: jest.fn(() => ({ getUnreadCountsForUser: async () => new Map() })) }));
jest.mock('../../../services/ConversationBridgeService', () => ({ ConversationBridgeService: jest.fn(() => ({ buildBridgeData: async () => new Map() })) }));

import { registerCoreRoutes } from '../../../routes/conversations/core';
import { registerSearchRoutes } from '../../../routes/conversations/search';
import { syncRoutes } from '../../../routes/sync';
import { recordBringPhrase, type BringPhraseDeps } from '../../../services/bring/bringPhrases';

const member = (conversationId: string, userId: string, role: string): MongoDocument => ({
  id: `p-${userId}-${conversationId}`, conversationId, userId, role, type: 'user', isActive: true, bannedAt: null, leftAt: null, joinedAt: AT(0), displayName: 'x', permissions: {},
  user: { id: userId, username: userId === AUTHOR ? 'awa' : 'mina', displayName: 'x', avatar: null, isActive: true, deactivatedAt: null, deletedAt: null },
});

const membersPerConversation = (rows: readonly MongoDocument[]) =>
  [...new Set(rows.map((row) => row.conversationId))].map((conversationId) => ({ conversationId, _count: { _all: rows.filter((row) => row.conversationId === conversationId).length } }));

const conversation = (id: string, h: number, extra: MongoDocument = {}): MongoDocument => ({
  id, identifier: `mee_${id}`, type: 'direct', title: `Salon ${id.slice(-1)}`, description: null, avatar: null, banner: null, communityId: null, community: null,
  isActive: true, closedAt: null, deletedAt: null, memberCount: 2, defaultWriteRole: 'everyone', isAnnouncementChannel: false, slowModeSeconds: 0,
  encryptionMode: 'server', encryptionEnabledAt: null, serverEncryptionKeyId: null, encryptionProtocol: null, autoTranslateEnabled: false,
  createdAt: AT(0), updatedAt: AT(h), lastMessageAt: AT(h), lastActivityAt: null, lastReactionAt: null, lastReactionId: null, activeCallId: null, firstMessageSentAt: AT(1),
  participants: [member(id, BLOCKER, 'creator'), member(id, AUTHOR, 'member')], userPreferences: [], messages: [], _count: { participants: 2 }, ...extra,
});

function store(only: 'spoken' | 'silent') {
  const target = only === 'spoken' ? conversation(DIRECT, 2) : conversation(SILENT, 2, { firstMessageSentAt: null });
  const conversations = [target, ...OTHERS.map((id, i) => conversation(id, 5 + i))];
  const messages: MongoDocument[] = [];
  const clocks: MongoDocument[] = [];
  const touch = ({ where, data }: { where: MongoDocument; data: MongoDocument }) => {
    const hit = conversations.filter((row) => matchesMongoWhere(row, where));
    hit.forEach((row) => Object.assign(row, data, { updatedAt: NOW }));
    return { count: hit.length };
  };
  const none = { findMany: async () => [], findFirst: async () => null, findUnique: async () => null, count: async () => 0 };
  const read = async (args: RequeteTriee) => moteurDeRang(conversations).lire(args).map((row) => ({ ...row }));
  const participants = () => conversations.flatMap((row) => row.participants as MongoDocument[]);
  const pick = (args: { where: MongoDocument }) => participants().filter((row) => matchesMongoWhere(row, args.where));
  const prisma = {
    conversation: {
      findMany: read,
      findFirst: async (args: RequeteTriee) => (await read(args))[0] ?? null,
      findUnique: async (args: RequeteTriee) => (await read(args))[0] ?? null,
      count: async (args: RequeteTriee) => (await read(args)).length,
      update: async (args: never) => touch(args), updateMany: async (args: never) => touch(args),
    },
    participant: { findMany: async (args: never) => pick(args), findFirst: async (args: never) => pick(args)[0] ?? null, count: async (args: never) => pick(args).length, groupBy: async (args: never) => membersPerConversation(pick(args)) },
    message: { ...none, create: async ({ data }: { data: MongoDocument }) => { const row = { id: `m-${messages.length}`, createdAt: NOW, ...data }; messages.push(row); return row; }, deleteMany: async () => ({ count: 0 }) },
    ownConversationClock: {
      upsert: async ({ create }: { create: MongoDocument }) => { clocks.push({ lineAt: null, activityAt: null, reactionAt: null, reactionId: null, ...create, updatedAt: NOW }); },
      findMany: async ({ where }: { where: MongoDocument }) => clocks.filter((row) => matchesMongoWhere(row, where)),
    },
    user: { ...none, findUnique: async ({ where }: { where: { id: string } }) => ({ id: where.id, username: 'x', displayName: 'x', systemLanguage: 'fr' }) },
    userMessageDeletion: none, reaction: none, callSession: none, conversationReadCursor: none, userConversationPreferences: none, conversationShareLink: none, userEventSeq: none,
  };
  const speak = async () => {
    const id = String(target.id);
    await recordBringPhrase({
      prisma: { ...prisma, conversation: { ...prisma.conversation, findFirst: async () => ({ ...target }) } }, notice: { broadcast: async () => undefined },
      createConversation: async () => ({ id }), allowed: async () => true, showsPreview: async () => true, exclusively: (_key: string, run: () => Promise<unknown>) => run(),
      seal: async () => { throw new Error('unused'); }, notifications: { createNotification: async () => null }, afterWrite: async () => undefined, now: () => NOW, report: () => undefined,
    } as unknown as BringPhraseDeps, { bringId: '0123456789abcdef01234567', direction: 'sent', phrase: 'need_help', fromUserId: AUTHOR, toUserId: BLOCKER, unheard: true });
    expect(messages).toHaveLength(1);
  };
  const get = async (as: string, url: string): Promise<unknown> => {
    viewer = as;
    const app = Fastify({ logger: false });
    app.decorate('prisma', prisma as never);
    app.decorate('redis', null as never);
    registerCoreRoutes(app, prisma as never, signIn, signIn);
    registerSearchRoutes(app, prisma as never, signIn);
    await app.register(syncRoutes);
    const res = await app.inject({ method: 'GET', url });
    await app.close();
    expect(res.statusCode).toBe(200);
    const { meta: _meta, ...body } = res.json();
    return JSON.parse(JSON.stringify(body, (key, value) => (key === 'checkpoint' ? undefined : value)));
  };
  return { speak, get, conversations };
}

const ids = (body: unknown): string[] => {
  const { data } = body as { data: { id: string }[] | { collections: { conversations: { modified: { id: string }[] } } } };
  return (Array.isArray(data) ? data : data.collections.conversations.modified).map(({ id }) => id);
};
const SINCE = AT(10).toISOString();
const SURFACES = [
  ['la liste', '/conversations?limit=2'],
  ['la page 2 au décalage', '/conversations?limit=2&offset=2'],
  ['la page 2 au curseur', `/conversations?limit=2&before=${OTHERS[1]}`],
  ['le delta de liste', `/conversations?updatedSince=${SINCE}`],
  ['la recherche', '/conversations/search?q=Salon'],
  ['/sync', `/sync?since=${SINCE}&collections=conversations`],
] as const;

describe('chez la personne qui a bloqué, la réponse est la même avec et sans la ligne', () => {
  it.each((['spoken', 'silent'] as const).flatMap((only) => SURFACES.map(([label, url]) => [only, label, url] as const)))('%s — %s', async (only, _label, url) => {
    const world = store(only);
    const before = await world.get(BLOCKER, url);
    await world.speak();
    expect(await world.get(BLOCKER, url)).toEqual(before);
  });
});

describe('chez son auteur, la conversation tient son rang', () => {
  it.each([['spoken', DIRECT], ['silent', SILENT]] as const)('%s', async (only, own) => {
    const world = store(only);
    const [page1, page2, cursor, delta, search, sync] = SURFACES.map(([, url]) => () => world.get(AUTHOR, url));
    expect(ids(await sync())).toEqual([]);
    expect(ids(await page1())).toEqual([OTHERS[2], OTHERS[1]]);
    await world.speak();
    expect(ids(await page1())).toEqual([own, OTHERS[2]]);
    expect(ids(await page2())).toEqual([OTHERS[1], OTHERS[0]]);
    expect(ids(await cursor())).toEqual([OTHERS[0]]);
    expect(ids(await world.get(AUTHOR, `/conversations?limit=2&before=${own}`))).toEqual([OTHERS[2], OTHERS[1]]);
    expect(ids(await delta())).toEqual([own]);
    expect(ids(await search())[0]).toBe(own);
    const served = await sync();
    expect(ids(served)).toEqual([own]);
    expect((served as { data: { collections: { conversations: { modified: { memberCount: number }[] } } } }).data.collections.conversations.modified[0].memberCount).toBe(2);
  });
});
