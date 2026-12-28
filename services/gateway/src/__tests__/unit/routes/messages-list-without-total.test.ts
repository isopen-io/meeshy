/**
 * `GET /conversations/:id/messages?total=false` — LA FENÊTRE SANS DÉCOMPTE (#26651).
 *
 * La page la plus récente payait un `count()` de tout le fil à chaque ouverture, revalidation et préchargement, pour un
 * total que les clients ne lisent pas. Ils disent désormais qu'ils n'en veulent pas : `hasMore` se MESURE alors par la
 * sonde `limit + 1`, comme sur les lectures par curseur, dans les DEUX blocs de pagination.
 *
 * Sans le paramètre rien ne change, `pagination.total` compris (clients déjà publiés).
 *
 * `?around=` ne compte pas non plus : ses deux « y a-t-il encore ? » lisent une ligne chacun, et la seconde moitié de ce
 * fichier tient leur VERDICT — cherché au-delà des BORDS de la fenêtre, jamais du bord opposé.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import Fastify, { type FastifyInstance } from 'fastify';

// ─── Mocks (avant l'import du module de route) ────────────────────────────────

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() }) },
  performanceLogger: { child: () => ({ error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() }) },
}));

const mockResolveConversationId = jest.fn();
jest.mock('../../../utils/conversation-id-cache', () => ({
  resolveConversationId: (...args: any[]) => mockResolveConversationId(...args),
}));

const mockCanAccessConversation = jest.fn();
jest.mock('../../../routes/conversations/utils/access-control', () => ({
  ...(jest.requireActual('../../../routes/conversations/utils/access-control') as Record<string, unknown>),
  canAccessConversation: (...args: any[]) => mockCanAccessConversation(...args),
}));

jest.mock('../../../services/MentionService', () => ({
  resolveMentionedUsers: jest.fn().mockResolvedValue([]),
}));

jest.mock('../../../services/message-translation/MessageTranslationService', () => ({
  MessageTranslationService: jest.fn().mockImplementation(() => ({})),
}));

jest.mock('../../../services/messaging/MessagingService', () => ({
  MessagingService: jest.fn().mockImplementation(() => ({})),
}));

jest.mock('../../../services/TrackingLinkService', () => ({
  TrackingLinkService: jest.fn().mockImplementation(() => ({})),
}));

jest.mock('../../../services/attachments', () => ({
  AttachmentService: jest.fn().mockImplementation(() => ({})),
}));

jest.mock('../../../services/PrivacyPreferencesService', () => ({
  PrivacyPreferencesService: jest.fn().mockImplementation(() => ({})),
}));

jest.mock('../../../services/PresenceVisibilityService', () => ({
  getPresenceVisibilityService: () => ({
    resolveForTargets: jest.fn().mockResolvedValue(new Map()),
  }),
}));


// ─── Import après les mocks ───────────────────────────────────────────────────

import { registerMessagesRoutes } from '../../../routes/conversations/messages';
import { findFirstIn, findManyIn, type MongoDocument } from '../../helpers/mongo-where';

const CONV_ID = '507f1f77bcf86cd799439101';
const USER_ID = '507f1f77bcf86cd799439122';
const PARTICIPANT_ID = '507f1f77bcf86cd799439133';

const LIMIT = 5;

const messageRow = (index: number) => ({
  id: `507f1f77bcf86cd7994392${String(index).padStart(2, '0')}`,
  conversationId: CONV_ID,
  senderId: USER_ID,
  content: `m${index}`,
  originalLanguage: 'fr',
  messageType: 'text',
  createdAt: new Date(Date.UTC(2026, 8, 30 - index)),
  updatedAt: new Date(Date.UTC(2026, 8, 30 - index)),
  translations: [],
  attachments: [],
  reactions: [],
});

type Page = {
  readonly data: ReadonlyArray<{ readonly id: string }>;
  readonly pagination?: { readonly total?: number; readonly offset: number; readonly limit: number; readonly hasMore: boolean };
  readonly cursorPagination: { readonly limit: number; readonly hasMore: boolean; readonly nextCursor: string | null };
  readonly hasNewer?: boolean;
};

async function read(threadSize: number, query: string) {
  const app: FastifyInstance = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  (app as any).socketIOHandler = { getManager: () => null };
  (app as any).notificationService = null;
  const thread = Array.from({ length: threadSize }, (_, index) => messageRow(index));
  const count = jest.fn<any>().mockResolvedValue(threadSize);
  const findMany = jest.fn<any>(async ({ take, skip = 0 }: { take: number; skip?: number }) => thread.slice(skip, skip + take));
  const prisma = {
    participant: {
      findFirst: jest.fn<any>().mockResolvedValue({ id: PARTICIPANT_ID, userId: USER_ID, isActive: true }),
      findMany: jest.fn<any>().mockResolvedValue([]),
    },
    message: { findFirst: jest.fn<any>().mockResolvedValue(null), count, findMany },
    user: { findFirst: jest.fn<any>().mockResolvedValue({ systemLanguage: 'fr', regionalLanguage: null, customDestinationLanguage: null, deviceLocale: null }) },
    reaction: { findMany: jest.fn<any>().mockResolvedValue([]) },
    attachmentStatusEntry: { findMany: jest.fn<any>().mockResolvedValue([]) },
  } as any;
  const auth = async (req: any) => {
    req.authContext = { type: 'registered', isAuthenticated: true, isAnonymous: false, userId: USER_ID, registeredUser: { id: USER_ID, role: 'USER' } };
  };
  registerMessagesRoutes(app, prisma, {} as any, auth, auth);
  await app.ready();
  const response = await app.inject({ method: 'GET', url: `/conversations/${CONV_ID}/messages?limit=${LIMIT}${query}` });
  await app.close();
  return { status: response.statusCode, body: response.json() as Page, count };
}

describe('GET /conversations/:id/messages?total=false (#26651)', () => {
  beforeEach(() => {
    mockResolveConversationId.mockResolvedValue(CONV_ID as never);
    mockCanAccessConversation.mockResolvedValue(true as never);
  });

  it('counts nothing and serves no total', async () => {
    const { status, body, count } = await read(LIMIT + 3, '&total=false');
    expect(status).toBe(200);
    expect(count).not.toHaveBeenCalled();
    expect(body.pagination).toEqual({ offset: 0, limit: LIMIT, hasMore: true });
  });

  it.each([
    ['shorter than the page', LIMIT - 1, false],
    ['exactly one page', LIMIT, false],
    ['one message more than the page', LIMIT + 1, true],
  ])('measures hasMore on a thread %s, alike in both blocks', async (_label, size, hasMore) => {
    const { body } = await read(size, '&total=false');
    expect(body.pagination?.hasMore).toBe(hasMore);
    expect(body.cursorPagination.hasMore).toBe(hasMore);
  });

  it('never serves the probe row, and continues from the last row served', async () => {
    const { body } = await read(LIMIT + 1, '&total=false');
    expect(body.data.map((message) => message.id)).toEqual(Array.from({ length: LIMIT }, (_, index) => messageRow(index).id));
    expect(body.cursorPagination.nextCursor).toBe(messageRow(LIMIT - 1).id);
  });

  it('keeps `offset` working', async () => {
    const { body, count } = await read(2 * LIMIT, `&total=false&offset=${LIMIT}`);
    expect(body.data[0]?.id).toBe(messageRow(LIMIT).id);
    expect(body.pagination).toEqual({ offset: LIMIT, limit: LIMIT, hasMore: false });
    expect(count).not.toHaveBeenCalled();
  });

  it.each(['', '&total=true'])('serves the total as before with "%s"', async (query) => {
    const { body, count } = await read(LIMIT + 3, query);
    expect(count).toHaveBeenCalledTimes(1);
    expect(body.pagination).toEqual({ total: LIMIT + 3, offset: 0, limit: LIMIT, hasMore: true });
    expect(body.data).toHaveLength(LIMIT);
  });
});

type Reader = {
  readonly historyVisibleFrom?: Date;
  readonly clearHistoryBefore?: Date;
  readonly hiddenMessageIds?: readonly string[];
  /** Les éphémères dont le décompte de CE lecteur a fini il y a plus d'une heure : lus en base, plus servis. */
  readonly lapsedMessageIds?: readonly string[];
};

const PARENT_ID = '507f1f77bcf86cd799439144';

/** `size` messages, le plus RÉCENT d'abord : `m0` est le présent, le dernier rang le début du fil. */
const threadOf = (size: number, overrides: (index: number) => MongoDocument = () => ({})): readonly MongoDocument[] =>
  Array.from({ length: size }, (_, index) => ({ ...messageRow(index), deletedAt: null, replyToId: null, ...overrides(index) }));

const at = (index: number): Date => messageRow(index).createdAt;
const idOf = (index: number): string => messageRow(index).id;

/** Les clauses sont ÉVALUÉES contre les documents : le verdict vient de ce que la base trouverait, pas de la forme d'un `where`. */
async function readAround(rows: readonly MongoDocument[], query: string, reader: Reader = {}) {
  const app: FastifyInstance = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  (app as any).socketIOHandler = { getManager: () => null };
  (app as any).notificationService = null;
  const count = jest.fn<any>().mockResolvedValue(rows.length);
  const { findMany } = findManyIn(rows);
  const prisma = {
    participant: {
      findFirst: jest.fn<any>().mockResolvedValue({ id: PARTICIPANT_ID, userId: USER_ID, role: 'member', historyVisibleFrom: reader.historyVisibleFrom ?? null }),
      findMany: jest.fn<any>().mockResolvedValue([]),
    },
    message: { findFirst: findFirstIn(rows), findMany: ({ where, orderBy, skip, take }: Parameters<typeof findMany>[0] = {}) => findMany({ where, orderBy, skip, take }), count },
    user: { findFirst: jest.fn<any>().mockResolvedValue({ systemLanguage: 'fr', regionalLanguage: null, customDestinationLanguage: null, deviceLocale: null }) },
    reaction: { findMany: jest.fn<any>().mockResolvedValue([]) },
    attachmentStatusEntry: { findMany: jest.fn<any>().mockResolvedValue([]) },
    userConversationPreferences: { findFirst: jest.fn<any>().mockResolvedValue({ clearHistoryBefore: reader.clearHistoryBefore ?? null }) },
    userMessageDeletion: { findMany: jest.fn<any>().mockResolvedValue((reader.hiddenMessageIds ?? []).map((messageId) => ({ messageId }))) },
    messageStatusEntry: { findMany: jest.fn<any>().mockResolvedValue((reader.lapsedMessageIds ?? []).map((messageId) => ({ messageId, participantId: PARTICIPANT_ID, ephemeralExpiresAt: at(0) }))) },
  } as any;
  const auth = async (req: any) => {
    req.authContext = { type: 'registered', isAuthenticated: true, isAnonymous: false, userId: USER_ID, registeredUser: { id: USER_ID, role: 'USER' } };
  };
  registerMessagesRoutes(app, prisma, {} as any, auth, auth);
  await app.ready();
  const response = await app.inject({ method: 'GET', url: `/conversations/${CONV_ID}/messages?${query}` });
  await app.close();
  expect(response.statusCode).toBe(200);
  const body = response.json() as Page;
  return {
    ranks: body.data.map((message) => rows.findIndex((row) => row.id === message.id)),
    hasOlder: body.cursorPagination.hasMore,
    hasNewer: body.hasNewer,
    nextCursor: body.cursorPagination.nextCursor,
    count,
  };
}

describe('GET /conversations/:id/messages?around= says what is left on each side (#26651)', () => {
  beforeEach(() => {
    mockResolveConversationId.mockResolvedValue(CONV_ID as never);
    mockCanAccessConversation.mockResolvedValue(true as never);
  });

  it.each([
    ['in the middle of the thread', 9, 4, [2, 3, 4, 5, 6], true, true],
    ['touching the present', 9, 1, [0, 1, 2, 3], true, false],
    ['on the newest message itself', 9, 0, [0, 1, 2], true, false],
    ['touching the start of the thread', 9, 7, [5, 6, 7, 8], false, true],
    ['on the oldest message itself', 9, 8, [6, 7, 8], false, true],
    ['holding the whole thread', 3, 1, [0, 1, 2], false, false],
  ])('a window %s', async (_label, size, target, ranks, hasOlder, hasNewer) => {
    const page = await readAround(threadOf(size), `limit=${LIMIT}&around=${idOf(target)}`);
    expect(page).toMatchObject({ ranks, hasOlder, hasNewer });
    expect(page.nextCursor).toBe(idOf(ranks[ranks.length - 1] as number));
    expect(page.count).not.toHaveBeenCalled();
  });

  it.each([
    ['in the middle', 4, true, true],
    ['the newest', 0, true, false],
    ['the oldest', 8, false, true],
  ])('a single message (`limit=1`), %s', async (_label, target, hasOlder, hasNewer) => {
    const page = await readAround(threadOf(9), `limit=1&around=${idOf(target)}`);
    expect(page).toMatchObject({ ranks: [target], hasOlder, hasNewer });
  });

  it('promises nothing under the reader\'s history floor', async () => {
    const reader = { historyVisibleFrom: at(6) };
    expect(await readAround(threadOf(9), `limit=${LIMIT}&around=${idOf(5)}`, reader)).toMatchObject({ ranks: [3, 4, 5, 6], hasOlder: false, hasNewer: true });
    expect(await readAround(threadOf(9), `limit=${LIMIT}&around=${idOf(3)}`, reader)).toMatchObject({ ranks: [1, 2, 3, 4, 5], hasOlder: true, hasNewer: true });
  });

  it('promises nothing before the instant from which the reader cleared the history', async () => {
    const page = await readAround(threadOf(9), `limit=${LIMIT}&around=${idOf(5)}`, { clearHistoryBefore: at(6) });
    expect(page).toMatchObject({ ranks: [3, 4, 5, 6], hasOlder: false, hasNewer: true });
  });

  it('promises none of the messages the reader removed from their own view', async () => {
    const newerRemoved = await readAround(threadOf(9), `limit=${LIMIT}&around=${idOf(3)}`, { hiddenMessageIds: [idOf(0), idOf(1)] });
    expect(newerRemoved).toMatchObject({ ranks: [2, 3, 4, 5], hasOlder: true, hasNewer: false });
    const olderRemoved = await readAround(threadOf(9), `limit=${LIMIT}&around=${idOf(5)}`, { hiddenMessageIds: [idOf(7), idOf(8)] });
    expect(olderRemoved).toMatchObject({ ranks: [3, 4, 5, 6], hasOlder: false, hasNewer: true });
  });

  it('promises none of the messages deleted for everyone', async () => {
    const rows = threadOf(9, (index) => (index < 2 ? { deletedAt: at(0) } : {}));
    expect(await readAround(rows, `limit=${LIMIT}&around=${idOf(3)}`)).toMatchObject({ ranks: [2, 3, 4, 5], hasOlder: true, hasNewer: false });
  });

  /* Un éphémère échu pour ce lecteur est LU par la fenêtre puis retiré d'elle : il est derrière lui, pas devant. */
  it.each([
    ['newest', [0, 1], 2, [2, 3, 4], true, false],
    ['oldest', [7, 8], 6, [4, 5, 6], false, true],
  ])('promises none of the ephemerals its own window just withheld, at its %s end', async (_label, lapsed, target, ranks, hasOlder, hasNewer) => {
    const rows = threadOf(9, (index) => (lapsed.includes(index) ? { ephemeralDuration: 30 } : {}));
    const page = await readAround(rows, `limit=${LIMIT}&around=${idOf(target)}`, { lapsedMessageIds: lapsed.map(idOf) });
    expect(page).toMatchObject({ ranks, hasOlder, hasNewer });
  });

  it('announces nothing around a message whose whole window has lapsed for this reader', async () => {
    const page = await readAround(threadOf(9, () => ({ ephemeralDuration: 30 })), `limit=1&around=${idOf(4)}`, { lapsedMessageIds: [idOf(4)] });
    expect(page).toMatchObject({ ranks: [], hasOlder: false, hasNewer: undefined, nextCursor: null });
  });

  /* Ce que les trois clients font du verdict : `before=<nextCursor>` vers le passé, `after=<date du plus récent>` vers le présent. */
  it.each(Array.from({ length: 9 }, (_, target) => target))('says yes exactly when the page a client would ask next holds something (target %i)', async (target) => {
    const rows = threadOf(9);
    const page = await readAround(rows, `limit=${LIMIT}&around=${idOf(target)}`);
    const older = await readAround(rows, `limit=${LIMIT}&before=${page.nextCursor}`);
    const newer = await readAround(rows, `limit=${LIMIT}&after=${at(page.ranks[0] as number).toISOString()}`);
    expect({ hasOlder: page.hasOlder, hasNewer: page.hasNewer }).toEqual({ hasOlder: older.ranks.length > 0, hasNewer: newer.ranks.length > 0 });
  });

  it('falls back to the present when the target is unknown, and says so', async () => {
    const page = await readAround(threadOf(9), `limit=${LIMIT}&around=${PARENT_ID}`);
    expect(page.ranks[0]).toBe(0);
    expect(page).toMatchObject({ hasOlder: true, hasNewer: false });
  });

  it('answers for the replies of a message, not for the rest of the conversation', async () => {
    const rows = threadOf(9, (index) => (index === 4 || index === 5 ? { replyToId: PARENT_ID } : {}));
    expect(await readAround(rows, `limit=${LIMIT}&replyToId=${PARENT_ID}&around=${idOf(4)}`)).toMatchObject({ ranks: [4, 5], hasOlder: false, hasNewer: false });
  });
});
