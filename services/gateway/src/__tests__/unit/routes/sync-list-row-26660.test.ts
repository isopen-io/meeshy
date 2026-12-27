/**
 * #26660 — `GET /sync?collections=conversations&conversationRow=list` sert la ligne de `GET /conversations`, celle-là
 * même : aperçu protégé, présence filtrée, non-lus, préférences et appel en cours. Les deux routes répondent ici sur la
 * MÊME base, chacune à travers son schéma de réponse réel, et leurs lignes se comparent octet pour octet.
 *
 * @jest-environment node
 */

import { afterEach, describe, it, expect, jest } from '@jest/globals';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import { servingRowRelations } from '../../helpers/row-relations-double';

const VIEWER_ID = '507f1f77bcf86cd799439000';
const PEER_ID = '507f1f77bcf86cd799439001';
const DM = '507f1f77bcf86cd799439a01';
const ONCE = '507f1f77bcf86cd799439a02';
const CALL_ID = '507f1f77bcf86cd799439b01';
const SINCE = '2026-12-01T00:00:00.000Z';
const URL_LIST = '/conversations';
const URL_LEAN = `/sync?collections=conversations&since=${SINCE}`;
const URL_RICH = `${URL_LEAN}&conversationRow=list`;
/** `/sync?conversationRow=list` sert toujours `updatedAt` ; la liste ne le sert qu'au client qui l'annonce. */
const LIST_DELTA = { 'x-meeshy-capabilities': 'list-delta' };

const mockUnread = new Map([[DM, 3]]);
let mockAuthContext: Record<string, unknown> = {};

const ACCOUNT = {
  type: 'user', isAuthenticated: true, isAnonymous: false, userId: VIEWER_ID, displayName: 'Alice',
  registeredUser: { id: VIEWER_ID, role: 'USER', systemLanguage: 'fr' },
};
const GUEST = { type: 'anonymous', isAuthenticated: true, isAnonymous: true, userId: 'guest-part', participantId: 'guest-part', displayName: 'Invité' };

jest.mock('../../../middleware/auth', () => ({
  createUnifiedAuthMiddleware: () => async (req: FastifyRequest) => {
    (req as unknown as { authContext: unknown }).authContext = mockAuthContext;
  },
}));

jest.mock('../../../utils/rate-limiter.js', () => ({
  createCustomRateLimiter: () => ({ middleware: () => async () => undefined }),
}));

jest.mock('../../../services/PresenceVisibilityService', () => ({
  getPresenceVisibilityService: () => ({
    resolveForTargets: async (_viewer: unknown, ids: readonly string[]) =>
      new Map(ids.map((id) => [id, { showOnline: false, showLastSeenTimestamp: false }])),
  }),
}));

jest.mock('../../../services/MessageReadStatusService', () => ({
  MessageReadStatusService: class {
    getUnreadCountsForUser() { return Promise.resolve(mockUnread); }
    getUnreadCount() { return Promise.resolve(0); }
  },
}));

import { registerConversationListRoute } from '../../../routes/conversations/core-list';
import { syncRoutes } from '../../../routes/sync';
import { SYNC_MAX_PAGE_BYTES } from '../../../routes/sync/budget';

type Row = Record<string, unknown>;

const at = (iso: string) => new Date(iso);

const member = (conversationId: string, userId: string, name: string): Row => ({
  id: `${conversationId}-${userId.slice(-3)}`, userId, conversationId, type: 'user', displayName: name, avatar: null,
  role: 'member', language: 'fr', nickname: null, joinedAt: at('2026-01-01T00:00:00Z'), isActive: true,
  isOnline: true, lastActiveAt: at('2026-12-20T10:00:00Z'),
  user: {
    id: userId, username: name.toLowerCase(), displayName: name, avatar: null, banner: null, firstName: null, lastName: null,
    equippedAvatarRing: null, isOnline: true, lastActiveAt: at('2026-12-20T10:00:00Z'), isActive: true,
  },
});

const message = (conversationId: string, over: Row): Row => {
  const { user, ...sender } = member(conversationId, PEER_ID, 'Bob') as Row & { user: Row };
  return {
    id: `${conversationId}-last`, conversationId, content: 'Hello', messageType: 'text', messageSource: 'user',
    createdAt: at('2026-12-20T10:00:00Z'), senderId: sender.id, originalLanguage: 'en',
    translations: { fr: { text: 'Bonjour' } }, isBlurred: false, isViewOnce: false, isEncrypted: false, effectFlags: 0,
    expiresAt: null, ephemeralDuration: null, replyToId: null, metadata: null, encryptionMode: null, encryptedContent: null,
    encryptionMetadata: null, forwardedFromId: null, attachments: [], _count: { attachments: 0 },
    sender: { id: sender.id, userId: PEER_ID, displayName: 'Bob', avatar: null, type: 'user', user },
    ...over,
  };
};

const conversation = (id: string, over: Row = {}): Row => ({
  id, title: null, description: null, type: 'direct', identifier: `conv-${id.slice(-3)}`, isActive: true,
  createdAt: at('2026-01-01T00:00:00Z'), updatedAt: at('2026-12-20T10:00:00Z'), lastMessageAt: at('2026-12-20T10:00:00Z'),
  banner: null, avatar: null, communityId: null, _count: { participants: 2 }, defaultWriteRole: 'everyone',
  isAnnouncementChannel: false, slowModeSeconds: 0, autoTranslateEnabled: true, encryptionMode: null, encryptionEnabledAt: null,
  lastReactionId: null, lastReactionAt: null, activeCallId: null, lastActivityAt: null,
  participants: [member(id, VIEWER_ID, 'Alice'), member(id, PEER_ID, 'Bob')],
  userPreferences: [], messages: [message(id, {})],
  ...over,
});

const dm = () => conversation(DM, {
  activeCallId: CALL_ID,
  userPreferences: [{ isPinned: true, isMuted: false, isArchived: false, tags: ['famille'], version: 4, clearHistoryBefore: null }],
});
const viewOnce = () => conversation(ONCE, {
  type: 'group', title: 'Voyage', createdAt: at('2026-12-19T00:00:00Z'), updatedAt: at('2026-12-21T10:00:00Z'),
  messages: [message(ONCE, { content: 'le code est 1234', isViewOnce: true, translations: { fr: { text: 'le code est 1234' } } })],
});

/** La base : la lecture de conversations rend ce que son `where` nomme et borne, départs lus à part. */
const database = (rows: readonly Row[], { departures = [], seats }: { departures?: readonly Row[]; seats?: readonly Row[] } = {}) => {
  const wanted = (where: any, row: Row): boolean => {
    if (!where) return true;
    if (Array.isArray(where.AND) && !where.AND.every((clause: any) => wanted(clause, row))) return false;
    if (where.id?.in && !where.id.in.includes(row.id)) return false;
    if (where.updatedAt?.gt && !((row.updatedAt as Date) > where.updatedAt.gt)) return false;
    return !(where.isActive === true && row.isActive === false);
  };
  const mine = seats ?? rows.map((row) => ({
    id: `${row.id}-${VIEWER_ID.slice(-3)}`, conversationId: row.id, role: 'member', type: 'user', joinedAt: at('2026-01-01T00:00:00Z'),
    leftAt: null, bannedAt: null, shareLinkId: null, historyVisibleFrom: null, permissions: null, anonymousSession: null, user: { role: 'USER' },
  }));
  const none = () => jest.fn<any>().mockResolvedValue([]);
  return servingRowRelations({
    conversation: {
      findMany: jest.fn<any>(async (args: any) => (args?.where?.firstMessageSentAt === null ? [] : rows
        .filter((row) => wanted(args?.where, row))
        .sort((a, b) => (a.updatedAt as Date).getTime() - (b.updatedAt as Date).getTime())
        .slice(0, args?.take))),
      count: jest.fn<any>().mockResolvedValue(rows.length),
    },
    participant: {
      findMany: jest.fn<any>(async (args: any) => {
        if (args?.where?.OR?.[0]?.leftAt) return departures;
        const among: string[] | undefined = args?.where?.conversationId?.in;
        return among ? mine.filter((seat) => among.includes(seat.conversationId as string)) : mine;
      }),
      findFirst: jest.fn<any>().mockResolvedValue(null),
    },
    message: { findFirst: jest.fn<any>().mockResolvedValue(null), findMany: none(), count: jest.fn<any>().mockResolvedValue(0) },
    callSession: { findMany: jest.fn<any>().mockResolvedValue([{ id: CALL_ID, status: 'active', startedAt: at('2026-12-20T09:59:00Z'), metadata: { type: 'video' }, participants: [{ id: 'cp', role: 'initiator' }] }]) },
    conversationReadCursor: { findMany: none() }, conversationEngagement: { findMany: none() }, conversationShareLink: { findMany: none() },
    ownConversationClock: { findMany: none() }, reaction: { findMany: none() }, userMessageDeletion: { findMany: none() },
    userConversationPreferences: { findMany: none() }, messageStatusEntry: { findMany: none() }, post: { findMany: none() },
    userEventSeq: { findUnique: jest.fn<any>().mockResolvedValue(null) },
    user: { findMany: none(), findUnique: jest.fn<any>().mockResolvedValue(null) },
    agentConversationSummary: { findUnique: jest.fn<any>().mockResolvedValue(null) },
    agentUserRole: { findMany: none() }, agentAnalysisSnapshot: { findMany: none() },
  } as any);
};

const opened: FastifyInstance[] = [];
const gateway = async (prisma: unknown, authContext: Record<string, unknown> = ACCOUNT): Promise<FastifyInstance> => {
  mockAuthContext = authContext;
  const app = Fastify({ logger: false });
  app.decorate('prisma', prisma as never);
  app.decorate('redis', null as never);
  registerConversationListRoute(app, prisma as never, async (req: FastifyRequest) => {
    (req as unknown as { authContext: unknown }).authContext = mockAuthContext;
  });
  await app.register(syncRoutes);
  await app.ready();
  opened.push(app);
  return app;
};

const read = async (app: FastifyInstance, url: string, headers: Record<string, string> = {}) => {
  const res = await app.inject({ method: 'GET', url, headers });
  expect(res.statusCode).toBe(200);
  return res.json();
};
const collectionOf = async (app: FastifyInstance, url: string, headers: Record<string, string> = {}) =>
  (await read(app, url, headers)).data.collections.conversations;
const byId = (rows: readonly any[]) => Object.fromEntries(rows.map((row) => [row.id, row]));

afterEach(async () => {
  await Promise.all(opened.splice(0).map((app) => app.close()));
});

describe('#26660 — la ligne de /sync est celle de la liste', () => {
  it('sert, ligne pour ligne, ce que GET /conversations sert au même lecteur', async () => {
    const app = await gateway(database([dm(), viewOnce()]));
    const list = byId((await read(app, URL_LIST, LIST_DELTA)).data);
    const page = await collectionOf(app, URL_RICH);

    expect(page.row).toBe('list');
    expect(byId([...page.added, ...page.modified])).toEqual(list);
    expect(list[DM]).toMatchObject({
      unreadCount: 3, lastMessageTranslations: { fr: 'Bonjour' }, activeCall: { id: CALL_ID, kind: 'video' },
      userPreferences: [{ isPinned: true, tags: ['famille'], version: 4 }],
    });
  });

  it('range une conversation neuve dans added et une connue dans modified', async () => {
    const page = await collectionOf(await gateway(database([dm(), viewOnce()])), URL_RICH);
    expect(page.added.map((row: any) => row.id)).toEqual([ONCE]);
    expect(page.modified.map((row: any) => row.id)).toEqual([DM]);
  });

  it('ne laisse sortir ni le contenu d’une vue unique, ni une présence masquée', async () => {
    const app = await gateway(database([dm(), viewOnce()]));
    const res = await app.inject({ method: 'GET', url: URL_RICH });
    const page = res.json().data.collections.conversations;
    expect(res.body).not.toContain('1234');
    expect(page.modified[0].participants.map((p: any) => [p.isOnline, p.lastActiveAt])).toEqual([[false, null], [false, null]]);
  });

  it('réduit les personnes pour un client identity-ref, comme la liste', async () => {
    const app = await gateway(database([dm()]));
    const headers = { 'x-meeshy-capabilities': 'identity-ref' };
    const list = (await read(app, URL_LIST, { 'x-meeshy-capabilities': 'identity-ref,list-delta' })).data[0];
    const [row] = (await collectionOf(app, URL_RICH, headers)).modified;
    expect(row).toEqual(list);
    expect(row.participants[1].user).not.toHaveProperty('username');
  });
});

describe('#9638 — le filigrane du delta ne va qu’au client qui l’annonce', () => {
  const list = async (headers: Record<string, string>) => (await gateway(database([dm()]))).inject({ method: 'GET', url: URL_LIST, headers });

  it.each([['sans en-tête', {}], ['avec les capacités du web déjà livré', { 'x-meeshy-capabilities': 'onboarding-age,onboarding-profile,identity-ref' }]])(
    'un ancien client, %s, reçoit la ligne d’avant, sans `updatedAt`', async (_label, headers) => {
      const res = await list(headers as Record<string, string>);
      expect(res.json().data[0]).toMatchObject({ id: DM, unreadCount: 3 });
      expect(res.json().data[0]).not.toHaveProperty('updatedAt');
    });

  it('un client `list-delta` reçoit l’horloge de la ligne, sous une réponse qui varie avec ses capacités', async () => {
    const res = await list(LIST_DELTA);
    expect(res.json().data[0].updatedAt).toBe('2026-12-20T10:00:00.000Z');
    expect(String(res.headers.vary).toLowerCase()).toContain('x-meeshy-capabilities');
    expect(res.headers.etag).not.toBe((await list({})).headers.etag);
  });
});

describe('#26660 — sans la demande, ou quand elle ne peut pas être honorée, rien ne change', () => {
  it('sans conversationRow : la ligne maigre, et aucun `row`', async () => {
    const page = await collectionOf(await gateway(database([dm()])), URL_LEAN);
    expect(page).not.toHaveProperty('row');
    expect(page.modified[0]).not.toHaveProperty('unreadCount');
    expect(page.modified[0]).not.toHaveProperty('lastMessage');
  });

  it.each([
    ['une valeur inconnue', `${URL_LEAN}&conversationRow=tout`],
    ['une projection `fields`, qui l’emporte', `${URL_RICH}&fields=conversations.id,conversations.title`],
  ])('%s : pas de `row`, pas de ligne riche', async (_label, url) => {
    const page = await collectionOf(await gateway(database([dm()])), url);
    expect(page).not.toHaveProperty('row');
    expect(page.modified[0]).not.toHaveProperty('unreadCount');
  });

  it('un invité garde la ligne maigre', async () => {
    const page = await collectionOf(await gateway(database([dm()]), GUEST), URL_RICH);
    expect(page).not.toHaveProperty('row');
    expect(page.modified[0]).not.toHaveProperty('unreadCount');
  });
});

describe('#26660 — la page reste bornée et les départs restent justes', () => {
  it('une page trop lourde est tronquée, et son curseur mène au reste', async () => {
    const heavy = Array.from({ length: 12 }, (_, i) => conversation(`507f1f77bcf86cd7994390${(16 + i).toString(16)}`, {
      description: 'x'.repeat(SYNC_MAX_PAGE_BYTES / 8), updatedAt: at(`2026-12-20T10:00:${String(i).padStart(2, '0')}Z`),
    }));
    const page = await collectionOf(await gateway(database(heavy)), URL_RICH);
    expect(page.truncated).toBe(true);
    expect(page.nextCursor).toEqual(expect.any(String));
    expect(page.modified.length).toBeGreaterThan(0);
    expect(page.modified.length).toBeLessThan(8);
  });

  it('compose au plus cent lignes par page, comme la liste', async () => {
    const many = Array.from({ length: 101 }, (_, i) => conversation(`507f1f77bcf86cd79943${(4096 + i).toString(16)}`, {
      updatedAt: at(new Date(Date.UTC(2026, 11, 20, 10, 0, i)).toISOString()),
    }));
    const page = await collectionOf(await gateway(database(many)), URL_RICH);
    expect(page.modified).toHaveLength(100);
    expect(page.truncated).toBe(true);
  });

  it('une conversation fermée sort de la liste : tombstone, jamais une ligne avec son aperçu', async () => {
    const closed = { ...dm(), isActive: false, closedAt: at('2026-12-20T10:00:00Z') };
    const page = await collectionOf(await gateway(database([closed, viewOnce()])), URL_RICH);
    expect(page.deleted).toEqual([{ id: DM, conversationId: DM, deletedAt: '2026-12-20T10:00:00.000Z' }]);
    expect(page.modified).toEqual([]);
    expect(page.added.map((row: any) => row.id)).toEqual([ONCE]);
  });

  it('une ancienne participation close ne retire pas une conversation où le lecteur siège encore', async () => {
    const left = { id: 'old-seat', conversationId: DM, leftAt: at('2026-12-10T00:00:00Z'), bannedAt: null, deletedForMe: null };
    const gone = { id: 'other-seat', conversationId: ONCE, leftAt: at('2026-12-11T00:00:00Z'), bannedAt: null, deletedForMe: null };
    const page = await collectionOf(await gateway(database([dm()], { departures: [left, gone] })), URL_LEAN);
    expect(page.deleted.map((t: any) => t.id)).toEqual([ONCE]);
  });
});
