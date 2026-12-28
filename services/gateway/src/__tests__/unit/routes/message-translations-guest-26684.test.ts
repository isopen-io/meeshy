/**
 * C17 (#26684) — l'explorateur de langues d'un INVITÉ. Son fil lui dit qu'une
 * traduction existe (`availableLanguages`) sans la servir ; `GET
 * /messages/:messageId/translations` la lui sert, sous la loi de lecture du fil.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import Fastify, { type FastifyInstance } from 'fastify';

const GUEST = { type: 'anonymous', isAuthenticated: true, isAnonymous: true, userId: 'a'.repeat(24), participantId: 'a'.repeat(24) };

jest.mock('../../../middleware/auth.js', () => ({
  createUnifiedAuthMiddleware: (_prisma: unknown, options: { allowAnonymous?: boolean }) =>
    async (request: { authContext?: unknown }, reply: { code(status: number): { send(body: unknown): unknown } }) => {
      if (!options.allowAnonymous) return reply.code(403).send({ success: false, error: 'account required' });
      request.authContext = GUEST;
      return undefined;
    },
  isRegisteredUser: () => false,
}));
jest.mock('../../../services/attachments/index.js', () => ({ AttachmentService: jest.fn() }));
jest.mock('../../../services/TrackingLinkService', () => ({ TrackingLinkService: jest.fn() }));

import messageRoutes from '../../../routes/messages';

const CONV_ID = 'c'.repeat(24);
const MESSAGE_ID = 'd'.repeat(24);
const SENT_AT = new Date('2026-12-20T10:00:00.000Z');

const guestRow = {
  id: GUEST.participantId, conversationId: CONV_ID, joinedAt: new Date('2026-12-01T00:00:00.000Z'), historyVisibleFrom: null, shareLinkId: 'l'.repeat(24),
};

type Where = { id?: string; userId?: string; conversationId?: string };

async function translationsFor(world: { memberOf: string; joinedAt?: Date; linkExpiresAt?: Date | null; message?: Record<string, unknown>; deadline?: Date }) {
  const participantFindFirst = jest.fn(async ({ where }: { where: Where }) =>
    where.id === GUEST.participantId && where.conversationId === world.memberOf && where.userId === undefined
      ? { ...guestRow, joinedAt: world.joinedAt ?? guestRow.joinedAt }
      : null);
  const link = { id: guestRow.shareLinkId, allowViewHistory: false, expiresAt: world.linkExpiresAt ?? null };
  const app: FastifyInstance = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  app.decorate('prisma', {
    message: {
      findFirst: jest.fn(async () => ({
        id: MESSAGE_ID, conversationId: CONV_ID, senderId: 'e'.repeat(24), content: 'Bonjour', originalLanguage: 'fr',
        translations: { es: { text: 'Hola', translationModel: 'basic', createdAt: SENT_AT } },
        createdAt: SENT_AT, deletedAt: null, isViewOnce: false, messageType: 'text', metadata: null, isEncrypted: false, encryptionMode: null,
        ...world.message,
      })),
      findUnique: jest.fn(async () => null),
    },
    participant: { findFirst: participantFindFirst, findMany: jest.fn(async () => []), count: jest.fn(async () => 2) },
    messageStatusEntry: {
      findFirst: jest.fn(async () => (world.deadline ? { ephemeralExpiresAt: world.deadline } : null)),
      findMany: jest.fn(async () => []),
    },
    conversationShareLink: { findUnique: jest.fn(async () => link), findFirst: jest.fn(async () => link) },
    userMessageDeletion: { findMany: jest.fn(async () => []) },
    userConversationPreferences: { findFirst: jest.fn(async () => null), findUnique: jest.fn(async () => null) },
  } as never);
  app.decorate('translationService', {} as never);
  app.decorate('socketIOHandler', { getManager: () => null } as never);
  await app.register(messageRoutes);
  try {
    return await app.inject({ method: 'GET', url: `/messages/${MESSAGE_ID}/translations` });
  } finally {
    await app.close();
  }
}

describe('GET /messages/:messageId/translations — un invité', () => {
  beforeEach(() => jest.clearAllMocks());

  it('lit les traductions d’un message de SA conversation', async () => {
    const res = await translationsFor({ memberOf: CONV_ID });

    expect(res.statusCode).toBe(200);
    expect(res.json().data.translations.map((t: { targetLanguage: string }) => t.targetLanguage)).toEqual(['es']);
  });

  it('ne lit rien d’une autre conversation', async () => {
    expect((await translationsFor({ memberOf: 'f'.repeat(24) })).statusCode).toBe(403);
  });

  it('ne lit pas un message d’avant son arrivée quand son lien ne montre pas l’historique', async () => {
    expect((await translationsFor({ memberOf: CONV_ID, joinedAt: new Date('2026-12-25T00:00:00.000Z') })).statusCode).toBe(404);
  });

  it('ne lit plus rien quand son lien a expiré', async () => {
    expect((await translationsFor({ memberOf: CONV_ID, linkExpiresAt: new Date('2026-12-21T00:00:00.000Z') })).statusCode).toBe(404);
  });

  it('ne lit plus un éphémère mort pour lui, même dans sa grâce', async () => {
    const res = await translationsFor({
      memberOf: CONV_ID,
      message: { ephemeralDuration: 60, effectFlags: 1, expiresAt: new Date(Date.now() + 86_400_000) },
      deadline: new Date(Date.now() - 600_000),
    });

    expect(res.body).not.toContain('Bonjour');
    expect(res.body).not.toContain('Hola');
  });

  it('lit un éphémère dont son décompte n’a pas commencé', async () => {
    const res = await translationsFor({
      memberOf: CONV_ID,
      message: { ephemeralDuration: 60, effectFlags: 1, expiresAt: new Date(Date.now() + 86_400_000) },
    });

    expect(res.json().data.translations).toHaveLength(1);
  });

  it('ne lit rien d’une vue unique purgée qu’il n’avait jamais ouverte', async () => {
    const res = await translationsFor({ memberOf: CONV_ID, message: { isViewOnce: true, viewOnceBurnedAt: SENT_AT } });

    expect(res.body).not.toContain('Bonjour');
    expect(res.body).not.toContain('Hola');
  });
});
