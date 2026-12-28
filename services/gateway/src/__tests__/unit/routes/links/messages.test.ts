/**
 * Unit tests for links/messages routes
 * Tests POST /links/:identifier/messages (anonymous).
 *
 * `POST /links/:identifier/messages/auth` a été RETIRÉE (#4188) : porte morte
 * sur les quatre clients, et pour le fil global `meeshy` elle écrivait un
 * `User.id` dans `Message.senderId` — colonne qui attend un `Participant.id` —
 * en court-circuitant la garde d'appartenance. Absence verrouillée par
 * `dead-doors-are-not-mounted.test.ts`.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, beforeAll, afterAll } from '@jest/globals';
import Fastify, { FastifyInstance } from 'fastify';

// ─── Mocks ────────────────────────────────────────────────────────────────────

jest.mock('../../../../utils/logger', () => ({ logError: jest.fn() }));

jest.mock('../../../../utils/session-token', () => ({
  hashSessionToken: jest.fn((token) => 'hashed-' + token),
}));

const mockUpdateTrackingLinks = jest.fn().mockResolvedValue(undefined);
jest.mock('../../../../services/TrackingLinkService', () => ({
  TrackingLinkService: jest.fn().mockImplementation(() => ({
    processExplicitLinksInContent: jest.fn(async ({ content }: any) => ({ processedContent: content, trackingLinks: [] })),
    collectContentTrackingLinks: jest.fn().mockResolvedValue([] as any),
    updateTrackingLinksMessageId: (...args: any[]) => mockUpdateTrackingLinks(...args),
  })),
}));

const mockAuthMiddleware = jest.fn();
jest.mock('../../../../middleware/auth', () => ({
  createUnifiedAuthMiddleware: () => mockAuthMiddleware,
  isRegisteredUser: (ctx: any) => ctx?.type === 'registered',
}));

jest.mock('@meeshy/shared/types/api-schemas', () => ({
  errorResponseSchema: { type: 'object', properties: {} },
}));

// Real response schemas: stubbing them permissively makes fast-json-stringify
// echo whatever the route hands it, so a truncating schema would still look
// correct. Only the Zod parse is replaced.
jest.mock('../../../../routes/links/types', () => ({
  ...(jest.requireActual('../../../../routes/links/types') as Record<string, unknown>),
  sendMessageSchema: { parse: (body: any) => ({ content: body.content, originalLanguage: body.originalLanguage || 'fr', messageType: body.messageType || 'text', clientMessageId: body.clientMessageId || 'cid_test', attachments: body.attachments }) },
}));

// ─── Import after mocks ───────────────────────────────────────────────────────

import { registerMessageRoutes } from '../../../../routes/links/messages';

// ─── Constants ────────────────────────────────────────────────────────────────

const USER_ID = 'user-abc123';
const IDENTIFIER = 'mshy_link_abc123';
const CONV_ID = '507f1f77bcf86cd799439022';
const PART_ID = '507f1f77bcf86cd799439033';
const SESSION_TOKEN = 'anon_session_token';
const MSG_ID = '507f1f77bcf86cd799439044';

const mockShareLink = {
  id: '507f1f77bcf86cd799439011',
  linkId: IDENTIFIER,
  conversationId: CONV_ID,
  isActive: true,
  expiresAt: null,
  allowAnonymousMessages: true,
  conversation: { id: CONV_ID, identifier: 'some-conv', title: 'Test', type: 'group' },
};

const mockAnonParticipant = {
  id: PART_ID,
  conversationId: CONV_ID,
  type: 'anonymous',
  displayName: 'anon',
  language: 'fr',
  sessionTokenHash: 'hashed-' + SESSION_TOKEN,
  isActive: true,
  permissions: { canSendMessages: true, canSendFiles: false, canSendImages: false },
  anonymousSession: { shareLinkId: '507f1f77bcf86cd799439011' },
};

const mockParticipantShareLink = {
  id: '507f1f77bcf86cd799439011',
  conversationId: CONV_ID,
  isActive: true,
  allowAnonymousMessages: true,
  expiresAt: null,
};

const mockMessage = {
  id: MSG_ID,
  content: 'Hello!',
  originalLanguage: 'fr',
  messageType: 'text',
  isEdited: false,
  editedAt: null,
  deletedAt: null,
  replyToId: null,
  createdAt: new Date(),
  updatedAt: new Date(),
  sender: { id: PART_ID, userId: null, displayName: 'anon', avatar: null, type: 'anonymous', language: 'fr', user: null },
};

const mockAuthContext = {
  type: 'registered' as const,
  userId: USER_ID,
  hasFullAccess: true,
  registeredUser: { id: USER_ID, username: 'alice', firstName: 'Alice', lastName: 'Smith', displayName: 'Alice Smith', avatar: null, role: 'USER' },
};

// ─── App factory ──────────────────────────────────────────────────────────────

async function buildApp(): Promise<FastifyInstance> {
  mockAuthMiddleware.mockImplementation(async (req: any) => {
    req.authContext = mockAuthContext;
  });

  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  app.decorate('prisma', {
    conversationShareLink: {
      findUnique: jest.fn().mockResolvedValue(mockShareLink),
    },
    participant: {
      findFirst: jest.fn().mockResolvedValue(mockAnonParticipant),
    },
    message: {
      create: jest.fn().mockResolvedValue(mockMessage),
    },
  });
  app.decorate('socketIOHandler', { getManager: () => null });
  await registerMessageRoutes(app);
  await app.ready();
  return app;
}

const VALID_BODY = { content: 'Hello!', clientMessageId: 'cid_550e8400-e29b-41d4-a716-446655440000' };

// ─── POST /links/:identifier/messages (anonymous) ────────────────────────────

describe('POST /links/:identifier/messages — anonymous', () => {
  let app: FastifyInstance;
  beforeAll(async () => {
    app = await buildApp();
    (app as any).prisma.conversationShareLink.findUnique.mockResolvedValue(mockShareLink);
    (app as any).prisma.participant.findFirst.mockResolvedValue(mockAnonParticipant);
    (app as any).prisma.conversationShareLink.findUnique.mockImplementation(async (opts: any) => {
      if (opts?.where?.id === mockAnonParticipant.anonymousSession.shareLinkId) return mockParticipantShareLink;
      return mockShareLink;
    });
  });
  afterAll(async () => { await app.close(); });

  it('returns 400 when session token missing (schema validation)', async () => {
    const res = await app.inject({ method: 'POST', url: '/links/' + IDENTIFIER + '/messages', payload: VALID_BODY });
    expect(res.statusCode).toBe(400);
  });

  it('returns 404 when share link not found', async () => {
    (app as any).prisma.conversationShareLink.findUnique.mockResolvedValueOnce(null);
    const res = await app.inject({
      method: 'POST', url: '/links/' + IDENTIFIER + '/messages',
      headers: { 'x-session-token': SESSION_TOKEN },
      payload: VALID_BODY,
    });
    expect(res.statusCode).toBe(404);
  });

  it('returns 404 when the address is neither a linkId nor a well-formed id', async () => {
    // La base REFUSE un identifiant mal formé (P2023) au lieu de ne rien trouver.
    (app as any).prisma.conversationShareLink.findUnique.mockRejectedValueOnce(new Error('Malformed ObjectID'));
    const res = await app.inject({
      method: 'POST', url: '/links/undefined/messages',
      headers: { 'x-session-token': SESSION_TOKEN },
      payload: VALID_BODY,
    });
    (app as any).prisma.conversationShareLink.findUnique.mockReset();
    (app as any).prisma.conversationShareLink.findUnique.mockImplementation(async (opts: any) =>
      opts?.where?.id === mockAnonParticipant.anonymousSession.shareLinkId ? mockParticipantShareLink : mockShareLink);
    expect(res.statusCode).toBe(404);
  });

  it('returns 401 when anonymous participant not found', async () => {
    (app as any).prisma.conversationShareLink.findUnique.mockResolvedValueOnce(mockShareLink);
    (app as any).prisma.participant.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce(null);
    const res = await app.inject({
      method: 'POST', url: '/links/' + IDENTIFIER + '/messages',
      headers: { 'x-session-token': SESSION_TOKEN },
      payload: VALID_BODY,
    });
    expect(res.statusCode).toBe(401);
  });

  it('returns 403 when anonymous messages not allowed', async () => {
    (app as any).prisma.conversationShareLink.findUnique.mockImplementationOnce(async () => mockShareLink)
      .mockImplementationOnce(async () => ({ ...mockParticipantShareLink, allowAnonymousMessages: false }));
    (app as any).prisma.participant.findFirst.mockResolvedValueOnce(mockAnonParticipant);
    const res = await app.inject({
      method: 'POST', url: '/links/' + IDENTIFIER + '/messages',
      headers: { 'x-session-token': SESSION_TOKEN },
      payload: VALID_BODY,
    });
    expect(res.statusCode).toBe(403);
  });

  // #4855 — le check lisait `permissions.canSendMessages` BRUT : la surcharge
  // que l'hôte pose ensuite par `PATCH …/participants/:id/rights` vit dans
  // `anonymousSession.rights` et n'était jamais vue. Non-régression : ce
  // témoin tombait tant que le site lisait l'instantané au lieu de
  // `resolveParticipantRights`.
  it('returns 403 quand l’hôte a retiré canSendMessages APRÈS le join (surcharge, jamais l’instantané brut)', async () => {
    (app as any).prisma.participant.findFirst.mockResolvedValueOnce({
      ...mockAnonParticipant,
      anonymousSession: { ...mockAnonParticipant.anonymousSession, rights: { canSendMessages: false } },
    });
    const res = await app.inject({
      method: 'POST', url: '/links/' + IDENTIFIER + '/messages',
      headers: { 'x-session-token': SESSION_TOKEN },
      payload: VALID_BODY,
    });
    expect(res.statusCode).toBe(403);
  });

  // #10470 — la garde commune d'un invité : la révocation DIFFÉRÉE d'un gros
  // lien (marque posée, lien rouvert depuis) retire l'écriture à tout invité
  // entré avant la marque ; un invité banni n'écrit plus non plus.
  it.each([
    ['entré avant la marque d’un lien rouvert', { joinedAt: new Date('2026-10-13T09:00:00Z'), bannedAt: null }],
    ['banni', { joinedAt: new Date('2026-10-13T09:45:00Z'), bannedAt: new Date('2026-10-13T09:50:00Z') }],
  ])('returns 410 GUEST_ACCESS_REVOKED pour un invité %s, sans rien écrire', async (_label, participation) => {
    (app as any).prisma.conversationShareLink.findUnique.mockImplementationOnce(async () => mockShareLink)
      .mockImplementationOnce(async () => ({ ...mockParticipantShareLink, guestRevocationPendingAt: new Date('2026-10-13T09:30:00Z') }));
    (app as any).prisma.participant.findFirst.mockResolvedValueOnce({ ...mockAnonParticipant, ...participation });
    (app as any).prisma.message.create.mockClear();

    const res = await app.inject({
      method: 'POST', url: '/links/' + IDENTIFIER + '/messages',
      headers: { 'x-session-token': SESSION_TOKEN },
      payload: VALID_BODY,
    });

    // Le code du corps n'est pas observable ici : ce harnais double les
    // schémas partagés (`api-schemas`), ce qui vide le corps d'erreur.
    expect(res.statusCode).toBe(410);
    expect((app as any).prisma.message.create).not.toHaveBeenCalled();
  });

  // #10492 — un accès FINI ne se lit pas comme une session inconnue (401, que
  // le client rejoue) : 410, le statut des autres portes.
  it('returns 410 pour un invité dont la participation est désactivée, sans rien écrire', async () => {
    const lookups: Array<Record<string, unknown>> = [];
    (app as any).prisma.conversationShareLink.findUnique.mockResolvedValueOnce(mockShareLink);
    (app as any).prisma.participant.findFirst
      .mockImplementationOnce(async (opts: any) => { lookups.push(opts.where); return null; })
      .mockImplementationOnce(async (opts: any) => { lookups.push(opts.where); return { id: PART_ID }; });
    (app as any).prisma.message.create.mockClear();

    const res = await app.inject({
      method: 'POST', url: '/links/' + IDENTIFIER + '/messages',
      headers: { 'x-session-token': SESSION_TOKEN },
      payload: VALID_BODY,
    });

    expect(res.statusCode).toBe(410);
    expect(lookups.map((where) => 'isActive' in where)).toEqual([true, false]);
    expect((app as any).prisma.message.create).not.toHaveBeenCalled();
  });

  it('returns 410 pour un invité dont le lien n’existe plus, sans rien écrire', async () => {
    (app as any).prisma.conversationShareLink.findUnique.mockImplementationOnce(async () => mockShareLink)
      .mockImplementationOnce(async () => null);
    (app as any).prisma.participant.findFirst.mockResolvedValueOnce(mockAnonParticipant);
    (app as any).prisma.message.create.mockClear();

    const res = await app.inject({
      method: 'POST', url: '/links/' + IDENTIFIER + '/messages',
      headers: { 'x-session-token': SESSION_TOKEN },
      payload: VALID_BODY,
    });

    expect(res.statusCode).toBe(410);
    expect((app as any).prisma.message.create).not.toHaveBeenCalled();
  });

  // #10492 — le lien de l'invité se lit par la COLONNE de sa participation
  // d'abord, la session embarquée en repli (`guestShareLinkId`), comme aux
  // autres portes : ici la colonne désigne un lien fermé, la session un lien
  // ouvert.
  it('lit le lien de l’invité par la colonne de sa participation avant la session embarquée', async () => {
    const columnLinkId = '507f1f77bcf86cd799439099';
    const readLinkIds: unknown[] = [];
    (app as any).prisma.conversationShareLink.findUnique.mockImplementationOnce(async () => mockShareLink)
      .mockImplementationOnce(async (opts: any) => {
        readLinkIds.push(opts?.where?.id);
        return opts?.where?.id === columnLinkId
          ? { ...mockParticipantShareLink, id: columnLinkId, isActive: false }
          : mockParticipantShareLink;
      });
    (app as any).prisma.participant.findFirst.mockResolvedValueOnce({ ...mockAnonParticipant, shareLinkId: columnLinkId });
    (app as any).prisma.message.create.mockClear();

    const res = await app.inject({
      method: 'POST', url: '/links/' + IDENTIFIER + '/messages',
      headers: { 'x-session-token': SESSION_TOKEN },
      payload: VALID_BODY,
    });

    expect(readLinkIds).toEqual([columnLinkId]);
    expect(res.statusCode).toBe(410);
    expect((app as any).prisma.message.create).not.toHaveBeenCalled();
  });

  it('returns 500 on service error', async () => {
    (app as any).prisma.conversationShareLink.findUnique.mockRejectedValueOnce(new Error('DB'));
    const res = await app.inject({
      method: 'POST', url: '/links/' + IDENTIFIER + '/messages',
      headers: { 'x-session-token': SESSION_TOKEN },
      payload: VALID_BODY,
    });
    expect(res.statusCode).toBe(500);
  });
});

