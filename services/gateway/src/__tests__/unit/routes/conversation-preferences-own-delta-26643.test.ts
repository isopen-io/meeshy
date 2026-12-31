/**
 * #26643 — épingler, mettre en sourdine, archiver, ranger, renommer, effacer l'historique ou tout remettre à zéro ne
 * change la ligne que pour UNE personne. Elle revient à SON delta (`?updatedSince=`, `/sync`), jamais à celui des
 * autres membres. Les gestes passent par les vraies routes d'écriture, les vraies lectures relisent le même magasin, et
 * les doubles ÉVALUENT les `where`.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import { matchesMongoWhere, type MongoDocument } from '../../helpers/mongo-where';
import { moteurDeRang, type RequeteTriee } from '../../helpers/list-rank-engine';

const ME = '507f1f77bcf86cd799439011';
const PEER = '507f1f77bcf86cd799439012';
const CONV = '507f1f77bcf86cd799439a01';
const BUSY = '507f1f77bcf86cd799439a02';
const CATEGORY = '507f1f77bcf86cd799439c01';
const AT = (h: number) => new Date(Date.UTC(2026, 11, 22, h));
const SINCE = AT(10).toISOString();
const GESTURE = AT(20);

const signIn = async (req: FastifyRequest) => {
  const userId = String(req.headers['x-as']);
  Object.assign(req, { authContext: { type: 'user', isAuthenticated: true, isAnonymous: false, hasFullAccess: true, userId, registeredUser: { id: userId, role: 'USER' } } });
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
import conversationPreferencesRoutes from '../../../routes/conversation-preferences';
import { syncRoutes } from '../../../routes/sync';
import userDeletionsRoutes from '../../../routes/user-deletions';
import { detachConversationsFromCategory, writeConversationPreferences } from '../../../services/conversationPreferencesSync';

const member = (conversationId: string, userId: string, role: string): MongoDocument => ({
  id: `p-${userId}-${conversationId}`, conversationId, userId, role, type: 'user', isActive: true, bannedAt: null, leftAt: null, joinedAt: AT(0), displayName: 'x', permissions: {},
  user: { id: userId, username: userId, displayName: 'x', avatar: null, isActive: true, deactivatedAt: null, deletedAt: null },
});

const conversation = (id: string, h: number, extra: MongoDocument = {}): MongoDocument => ({
  id, identifier: `mee_${id}`, type: 'direct', title: null, description: null, avatar: null, banner: null, communityId: null, community: null,
  isActive: true, closedAt: null, deletedAt: null, memberCount: 2, defaultWriteRole: 'everyone', isAnnouncementChannel: false, slowModeSeconds: 0,
  encryptionMode: 'server', encryptionEnabledAt: null, serverEncryptionKeyId: null, encryptionProtocol: null, autoTranslateEnabled: false,
  createdAt: AT(0), updatedAt: AT(h), lastMessageAt: AT(h), lastActivityAt: null, lastReactionAt: null, lastReactionId: null, activeCallId: null, firstMessageSentAt: AT(1),
  participants: [member(id, PEER, 'creator'), member(id, ME, 'member')], messages: [], _count: { participants: 2 }, ...extra,
});

/** Les listes d'identifiants qu'un `where` compare : le coût de chacune croît comme son carré (`read-by-ids.ts`). */
const idLists = (value: unknown): number[] => {
  if (value === null || typeof value !== 'object' || value instanceof Date) return [];
  return Object.entries(value).flatMap(([key, inner]) => {
    const named = key === 'id' ? (inner as { in?: unknown; notIn?: unknown } | null)?.in ?? (inner as { notIn?: unknown } | null)?.notIn : undefined;
    return Array.isArray(named) ? [named.length] : idLists(inner);
  });
};

/** Une lecture de conversations : ce qu'elle compare, et combien de lignes ENTIÈRES (pas seulement leurs clés) elle rapporte. */
type Reading = { readonly lists: readonly number[]; readonly wholeRows: number };

type Extras = { readonly ownClocks?: readonly MongoDocument[]; readonly unreadable?: boolean; readonly crowd?: readonly MongoDocument[]; readonly watch?: (read: Reading) => void };

/** `CONV` n'a plus bougé depuis des heures ; `BUSY`, plus récente dans la liste, non plus. */
function world(quiet: MongoDocument = conversation(CONV, 2), { ownClocks = [], unreadable = false, crowd = [], watch = () => undefined }: Extras = {}) {
  const conversations = [quiet, conversation(BUSY, 5), ...crowd];
  const members = conversations.flatMap((row) => row.participants as MongoDocument[]);
  const unset = { isPinned: false, isMuted: false, mentionsOnly: false, isArchived: false, tags: [], categoryId: null, orderInCategory: null, customName: null, reaction: null, readingMode: 'auto', clearHistoryBefore: null, version: 0 };
  let preferences: MongoDocument[] = [];
  let now = GESTURE;

  const written = (row: MongoDocument, { version, ...data }: MongoDocument): MongoDocument => ({
    ...row, ...data, version: typeof version === 'object' ? Number(row.version) + 1 : version ?? row.version, updatedAt: now,
  });
  const save = (row: MongoDocument) => { preferences = [...preferences.filter(({ id }) => id !== row.id), row]; return row; };
  const heldBy = (where: MongoDocument) => preferences.filter((row) => matchesMongoWhere(row, where));
  const preferenceOf = (where: { userId_conversationId: MongoDocument }) => heldBy(where.userId_conversationId)[0];

  const none = { findMany: async () => [], findFirst: async () => null, findUnique: async () => null, count: async () => 0, updateMany: async () => ({ count: 0 }) };
  const read = async (args: RequeteTriee & { select?: { title?: true; userPreferences?: { where: MongoDocument } } }) => {
    const found = moteurDeRang(conversations).lire(args);
    watch({ lists: idLists(args.where), wholeRows: args.select?.title ? found.length : 0 });
    return found.map((row) => ({
      ...row, ...(args.select?.userPreferences ? { userPreferences: heldBy({ ...args.select.userPreferences.where, conversationId: row.id }) } : {}),
    }));
  };
  const pick = ({ where }: { where: MongoDocument }) => members.filter((row) => matchesMongoWhere(row, where));

  const prisma = {
    conversation: { findMany: read, findFirst: async (args: never) => (await read(args))[0] ?? null, findUnique: async (args: never) => (await read(args))[0] ?? null, count: async (args: never) => (await read(args)).length },
    participant: {
      findMany: async (args: never) => pick(args), findFirst: async (args: never) => pick(args)[0] ?? null, count: async (args: never) => pick(args).length,
      groupBy: async (args: never) => [...new Set(pick(args).map((row) => row.conversationId))].map((conversationId) => ({ conversationId, _count: { _all: 2 } })),
    },
    userConversationPreferences: {
      findMany: async ({ where }: { where: MongoDocument }) => {
        if (unreadable && where.updatedAt) throw new Error('unreachable');
        return heldBy(where);
      },
      findUnique: async ({ where }: { where: { userId_conversationId: MongoDocument } }) => preferenceOf(where) ?? null,
      // Comme Prisma : `@updatedAt` se pose à chaque écriture, création comprise.
      upsert: async ({ where, create, update }: { where: { userId_conversationId: MongoDocument }; create: MongoDocument; update: MongoDocument }) => {
        const known = preferenceOf(where);
        return save(known ? written(known, update) : written({ id: `pref-${preferences.length}`, ...unset }, create));
      },
      update: async ({ where, data }: { where: { userId_conversationId: MongoDocument }; data: MongoDocument }) => {
        const known = preferenceOf(where);
        if (!known) throw Object.assign(new Error('not found'), { code: 'P2025' });
        return save(written(known, data));
      },
      updateMany: async ({ where, data }: { where: MongoDocument; data: MongoDocument }) => ({ count: heldBy(where).map((row) => save(written(row, data))).length }),
    },
    userConversationCategory: { ...none, findFirst: async () => ({ id: CATEGORY }) },
    user: { ...none, findUnique: async ({ where }: { where: { id: string } }) => ({ id: where.id, username: 'x', displayName: 'x', systemLanguage: 'fr' }) },
    message: none, ownConversationClock: { findMany: async ({ where }: { where: MongoDocument }) => ownClocks.filter((row) => matchesMongoWhere(row, where)) }, userMessageDeletion: none, reaction: none, callSession: none, conversationReadCursor: none, conversationShareLink: none, userEventSeq: none, notification: none,
  };

  const withApp = async <T>(run: (app: FastifyInstance) => Promise<T>): Promise<T> => {
    const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
    app.decorate('prisma', prisma as never);
    app.decorate('redis', null as never);
    app.decorate('authenticate', signIn as never);
    registerCoreRoutes(app, prisma as never, signIn, signIn);
    await app.register(syncRoutes);
    await app.register(conversationPreferencesRoutes);
    await app.register(userDeletionsRoutes);
    try {
      return await run(app);
    } finally {
      await app.close();
    }
  };
  const get = (as: string, url: string, headers: Record<string, string> = {}) =>
    withApp((app) => app.inject({ method: 'GET', url, headers: { 'x-as': as, 'x-meeshy-capabilities': 'list-delta', ...headers } }));
  const send = async (method: 'PUT' | 'POST' | 'DELETE', url: string, payload?: object) => {
    const res = await withApp((app) => app.inject({ method, url, headers: { 'x-as': ME }, ...(payload ? { payload } : {}) }));
    expect(res.statusCode).toBe(200);
  };
  return {
    get, send,
    at: (moment: Date) => { now = moment; },
    onServer: <T>(run: (app: FastifyInstance) => Promise<T>) => withApp(run),
  };
}

type World = ReturnType<typeof world>;
type ServedRow = { readonly id: string; readonly updatedAt: string; readonly userPreferences?: ReadonlyArray<Record<string, unknown>> };

const LIST = `/conversations?updatedSince=${SINCE}`;
const LEAN = `/sync?since=${SINCE}&collections=conversations`;
const RICH = `${LEAN}&conversationRow=list`;
const DELTAS = [['GET /conversations?updatedSince=', LIST], ['GET /sync', LEAN], ['GET /sync?conversationRow=list', RICH]] as const;

const rowsOf = async (at: World, as: string, url: string): Promise<ServedRow[]> => {
  const res = await at.get(as, url);
  expect(res.statusCode).toBe(200);
  const { data } = res.json();
  if (Array.isArray(data)) return data;
  const { added, modified } = data.collections.conversations;
  return [...added, ...modified];
};
const idsOf = async (at: World, as: string, url: string) => (await rowsOf(at, as, url)).map(({ id }) => id);

const PREFERENCE = `/user-preferences/conversations/${CONV}`;
const GESTURES: ReadonlyArray<readonly [string, (at: World) => Promise<void>, Record<string, unknown>]> = [
  ['épingler', ({ send }) => send('PUT', PREFERENCE, { isPinned: true }), { isPinned: true }],
  ['mettre en sourdine', ({ send }) => send('PUT', PREFERENCE, { isMuted: true }), { isMuted: true }],
  ['archiver', ({ send }) => send('PUT', PREFERENCE, { isArchived: true }), { isArchived: true }],
  ['ranger à une place', ({ send }) => send('POST', '/user-preferences/reorder', { updates: [{ conversationId: CONV, orderInCategory: 3 }] }), { orderInCategory: 3 }],
  ['effacer l’historique', ({ send }) => send('POST', `/api/v1/conversations/${CONV}/clear-history`, { beforeDate: AT(1).toISOString() }), { clearHistoryBefore: AT(1).toISOString() }],
  ['tout remettre à zéro', async ({ at, send }) => {
    at(AT(3));
    await send('PUT', PREFERENCE, { isPinned: true });
    at(GESTURE);
    await send('DELETE', PREFERENCE);
  }, { isPinned: false }],
  ['supprimer la catégorie où elle est rangée', async ({ at, send, onServer }) => {
    at(AT(3));
    await send('PUT', PREFERENCE, { categoryId: CATEGORY });
    at(GESTURE);
    await onServer((app) => detachConversationsFromCategory(app, { userId: ME, categoryId: CATEGORY }));
  }, { categoryId: null }],
];

describe('#26643 — une préférence écrite revient au delta de son auteur, et de lui seul', () => {
  it.each(GESTURES.flatMap(([gesture, act]) => DELTAS.map(([route, url]) => [gesture, route, act, url] as const)))('%s — %s', async (_gesture, _route, act, url) => {
    const at = world();
    expect(await idsOf(at, ME, url)).toEqual([]);

    await act(at);

    expect(await idsOf(at, ME, url)).toEqual([CONV]);
    expect(await idsOf(at, PEER, url)).toEqual([]);
  });

  it.each(GESTURES)('%s : la ligne rendue porte la préférence écrite', async (_gesture, act, expected) => {
    const at = world();
    await act(at);
    for (const url of [LIST, RICH]) expect((await rowsOf(at, ME, url))[0].userPreferences).toMatchObject([expected]);
  });

  it('le validateur de /sync change pour son auteur, et confirme encore un 304 à l’autre membre', async () => {
    const at = world();
    const [mine, theirs] = await Promise.all([at.get(ME, RICH), at.get(PEER, RICH)]).then((all) => all.map((res) => String(res.headers.etag)));
    expect((await at.get(ME, RICH, { 'if-none-match': mine })).statusCode).toBe(304);

    await at.send('PUT', PREFERENCE, { isPinned: true });

    const fresh = await at.get(ME, RICH, { 'if-none-match': mine });
    expect(fresh.statusCode).toBe(200);
    expect(fresh.headers.etag).not.toBe(mine);
    expect((await at.get(PEER, RICH, { 'if-none-match': theirs })).statusCode).toBe(304);
  });
});

describe('#26643 — la fenêtre du delta reste juste', () => {
  it.each(DELTAS)('%s : l’horloge servie est celle du geste, et le delta suivant ne relit plus la ligne', async (_route, url) => {
    const at = world();
    await at.send('PUT', PREFERENCE, { isPinned: true });
    expect((await rowsOf(at, ME, url)).map(({ updatedAt }) => updatedAt)).toEqual([GESTURE.toISOString()]);
    expect(await idsOf(at, ME, url.replace(SINCE, GESTURE.toISOString()))).toEqual([]);
  });

  it.each([['maigres', LEAN], ['de liste', RICH]] as const)('lignes %s : une page par ligne, le geste et le message passent chacun une fois, dans l’ordre de leurs horloges', async (_label, url) => {
    const at = world(conversation(CONV, 15));
    await at.send('PUT', `/user-preferences/conversations/${BUSY}`, { isMuted: true });
    const read = async (cursor: string | null, left = 5): Promise<string[]> => {
      const { conversations } = (await at.get(ME, `${url}&limit=1${cursor ? `&cursor=${cursor}` : ''}`)).json().data.collections;
      const ids = [...conversations.added, ...conversations.modified].map(({ id }: ServedRow) => id);
      return conversations.nextCursor && left > 1 ? [...ids, ...await read(conversations.nextCursor, left - 1)] : ids;
    };
    expect(await read(null)).toEqual([CONV, BUSY]);
  });

  it('la page delta de la liste se tronque dans le même ordre', async () => {
    const at = world(conversation(CONV, 15));
    await at.send('PUT', `/user-preferences/conversations/${BUSY}`, { isMuted: true });
    expect(await idsOf(at, ME, `${LIST}&limit=1`)).toEqual([CONV]);
    expect(await idsOf(at, ME, `${LIST}&limit=1&offset=1`)).toEqual([BUSY]);
  });
});

describe('#26643 — cent cinquante conversations rangées d’un geste', () => {
  const crowd = Array.from({ length: 150 }, (_, n) => conversation(`607f1f77bcf86cd799${String(n).padStart(6, '0')}`, 2));
  const ids = crowd.map((row) => String(row.id));

  const allArranged = async (extras: Extras = {}) => {
    const readings: Reading[] = [];
    const at = world(undefined, { crowd, ...extras, watch: (reading) => { readings.push(reading); } });
    await at.send('POST', '/user-preferences/reorder', { updates: ids.map((conversationId, orderInCategory) => ({ conversationId, orderInCategory })) });
    return { at, readings };
  };
  const total = (numbers: readonly number[]) => numbers.reduce((sum, n) => sum + n, 0);

  it('reviennent toutes à la liste, sans qu’une lecture compare plus de cent identifiants', async () => {
    const { at, readings } = await allArranged();
    const pages = await Promise.all([0, 60, 120].map((offset) => idsOf(at, ME, `${LIST}&limit=60&offset=${offset}`)));
    expect(pages.flat()).toEqual(ids);
    expect(Math.max(...readings.flatMap(({ lists }) => lists))).toBe(100);
  });

  type Page = { readonly ids: readonly string[]; readonly compared: number; readonly wholeRows: number };

  /** Les pages de `/sync`, bout à bout, et ce que chacune a coûté. Un curseur qui n'avance plus s'arrête à la dixième. */
  const walk = async (at: World, readings: Reading[], url: string, cursor: string | null = null, left = 10): Promise<readonly Page[]> => {
    const before = readings.length;
    const { conversations } = (await at.get(ME, `${url}${cursor ? `&cursor=${cursor}` : ''}`)).json().data.collections;
    const read = readings.slice(before);
    const page = {
      ids: [...conversations.added, ...conversations.modified].map(({ id }: ServedRow) => id),
      compared: total(read.flatMap(({ lists }) => lists)), wholeRows: total(read.map(({ wholeRows }) => wholeRows)),
    };
    return conversations.nextCursor && left > 1 ? [page, ...await walk(at, readings, url, conversations.nextCursor, left - 1)] : [page];
  };

  // Depuis l'origine : ainsi l'application iOS relit toute sa liste, et toutes les préférences jamais écrites comptent.
  const EPOCH = new Date(0).toISOString();
  it.each([
    ['maigres', LEAN, 60], ['de liste', RICH, 60], ['maigres, depuis l’origine', LEAN.replace(SINCE, EPOCH), 60],
    ['de liste, depuis l’origine', RICH.replace(SINCE, EPOCH), 60], ['maigres, d’un seul tenant', LEAN, 200],
  ] as const)('reviennent toutes à /sync, lignes %s : une page nomme chaque conversation une fois et ne lit entières que ses propres lignes', async (_label, url, limit) => {
    const { at, readings } = await allArranged();
    const pages = await walk(at, readings, `${url}&limit=${limit}`);
    const everyConversation = crowd.length + 2;
    expect(pages.flatMap((page) => page.ids)).toEqual(url.includes(SINCE) ? ids : [CONV, BUSY, ...ids]);
    for (const { compared, wholeRows } of pages) {
      expect(wholeRows).toBeLessThanOrEqual(limit + 1);
      expect(compared).toBeLessThanOrEqual(everyConversation + wholeRows);
    }
  });

  it('celle où l’on tient deux places ne revient qu’une fois, et celle qu’on a fermée revient quand même', async () => {
    const last = crowd.length - 1;
    const { at } = await allArranged({ crowd: crowd.map((row, n) => ({
      ...row,
      ...(n === 1 ? { isActive: false, closedAt: AT(9) } : {}),
      // La seconde place se lit loin de la première : les deux ne tombent pas dans la même lecture.
      ...(n === last ? { participants: [...(row.participants as MongoDocument[]), { ...member(ids[0], ME, 'member'), id: 'p-second-seat' }] } : {}),
    })) });
    expect(await idsOf(at, ME, `${LEAN}&limit=200`)).toEqual(ids);
  });
});

describe('#26643 — la ligne qui porte déjà une horloge propre', () => {
  const own = (h: number): MongoDocument => ({ id: `${ME}:${CONV}`, userId: ME, conversationId: CONV, lineAt: AT(12), activityAt: null, reactionAt: null, reactionId: null, updatedAt: AT(h) });

  it.each([['le geste, plus récent', 12, GESTURE], ['sa ligne masquée, plus récente', 21, AT(21)]] as const)('est datée par %s, et garde son rang à elle', async (_label, h, dated) => {
    const at = world(conversation(CONV, 2), { ownClocks: [own(h)] });
    await at.send('PUT', PREFERENCE, { isPinned: true });
    const rows = (await at.get(ME, LEAN)).json().data.collections.conversations.modified;
    expect(rows).toMatchObject([{ id: CONV, updatedAt: dated.toISOString(), lastMessageAt: AT(12).toISOString() }]);
  });
});

describe('#26643 — des préférences illisibles', () => {
  it.each(DELTAS)('%s échoue : le client garde sa liste et sa borne, et redemande la même fenêtre', async (_route, url) => {
    expect((await world(undefined, { unreadable: true }).get(ME, url)).statusCode).toBe(500);
  });

  it('la liste ordinaire ne les lit pas', async () => {
    expect((await world(undefined, { unreadable: true }).get(ME, '/conversations')).statusCode).toBe(200);
  });
});

describe('#26643 — ce qu’une préférence ne change pas', () => {
  it('le rang de la ligne dans la liste', async () => {
    const at = world();
    const before = await idsOf(at, ME, '/conversations');
    await at.send('PUT', PREFERENCE, { isPinned: true });
    expect(before).toEqual([BUSY, CONV]);
    expect(await idsOf(at, ME, '/conversations')).toEqual(before);
  });

  it.each([...DELTAS, ['GET /conversations', '/conversations']] as const)('%s : une conversation silencieuse que l’autre a créée ne se révèle pas', async (_route, url) => {
    const at = world(conversation(CONV, 2, { firstMessageSentAt: null }));
    await at.onServer((app) => writeConversationPreferences(app, { userId: ME, conversationId: CONV, data: { customName: 'Awa' }, unannounced: true }));
    expect(await idsOf(at, ME, url)).not.toContain(CONV);
  });
});
