/**
 * `GET /conversations/:id/messages?total=false` — LA FENÊTRE SANS DÉCOMPTE (#26651).
 *
 * La page la plus récente payait un `count()` de tout le fil à chaque ouverture, revalidation et préchargement, pour un
 * total que les clients ne lisent pas. Ils disent désormais qu'ils n'en veulent pas : `hasMore` se MESURE alors par la
 * sonde `limit + 1`, comme sur les lectures par curseur, dans les DEUX blocs de pagination.
 *
 * Sans le paramètre rien ne change, `pagination.total` compris (clients déjà publiés).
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
