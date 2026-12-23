/**
 * #24359 (H2) — la langue d'un message se change EN LE MODIFIANT.
 *
 * À dix mots la langue d'envoi est figée et la pastille quitte la barre ; la
 * seule façon de la corriger ensuite est l'édition. `PUT /messages/:messageId`
 * — le transport d'édition du client iOS — ne lisait aucune langue : corriger
 * « espagnol » en « portugais » n'atteignait ni la base ni la retraduction.
 *
 * Il reçoit désormais `originalLanguage`, OPTIONNEL, comme sa jumelle
 * `PUT /conversations/:id/messages/:messageId` : présent, il est canonicalisé
 * puis écrit ET sert de source à la retraduction ; absent, rien n'est réécrit —
 * l'omettre veut dire « je n'affirme rien sur la langue », jamais « français ».
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import Fastify, { FastifyInstance } from 'fastify';

// ─── Mocks ────────────────────────────────────────────────────────────────────

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ error: jest.fn(), warn: jest.fn(), info: jest.fn() }) },
}));

const mockAuthMiddleware = jest.fn();
jest.mock('../../../middleware/auth', () => ({
  createUnifiedAuthMiddleware: () => mockAuthMiddleware,
  isRegisteredUser: (ctx: any) => ctx?.type === 'registered',
}));

jest.mock('../../../services/attachments/index', () => ({
  AttachmentService: jest.fn().mockImplementation(() => ({ deleteAttachment: jest.fn() })),
}));

jest.mock('../../../services/attachments/attachmentIncludes', () => ({
  attachmentMediaSelect: {},
  attachmentFullSelect: {},
  attachmentForwardPreviewSelect: {},
}));

jest.mock('../../../services/message-translation/MessageTranslationService', () => ({
  MessageTranslationService: jest.fn().mockImplementation(() => ({})),
}));

jest.mock('../../../validation/helpers', () => ({
  validateParams: jest.fn(() => async () => {}),
  validateBody: jest.fn(() => async () => {}),
  validateQuery: jest.fn(() => async () => {}),
}));

jest.mock('../../../validation/messages-schemas', () => ({
  MessageParamsSchema: {},
  AttachmentParamsSchema: {},
  UpdateMessageBodySchema: {},
  MessageStatusBodySchema: {},
  MessageStatusDetailsQuerySchema: {},
  AttachmentStatusBodySchema: {},
}));

jest.mock('../../../services/MessageReadStatusService', () => ({
  MessageReadStatusService: jest.fn().mockImplementation(() => ({})),
}));

jest.mock('../../../services/messaging/messageLinks', () => ({
  reconcileEditedLinks: jest.fn<any>(async (params: any) => ({
    processedContent: params.content,
    trackingLinks: [],
    reconciled: true,
  })),
  mergeTrackingLinksIntoMetadata: (_existing: unknown, links: any[]) =>
    (links.length > 0 ? { trackingLinks: links } : null),
}));

jest.mock('../../../services/messaging/messageMentions', () => ({
  reconcileEditedMentions: jest.fn<any>().mockResolvedValue({
    validatedUsernames: [],
    validatedUserIds: [],
    newlyMentionedUserIds: [],
    reconciled: true,
  }),
}));

jest.mock('../../../socketio/emitMentionCreated', () => ({ emitMentionCreated: jest.fn() }));

const mockBroadcastMessageMutation = jest.fn<any>().mockResolvedValue(undefined);
jest.mock('../../../socketio/broadcastMessageMutation', () => ({
  broadcastMessageMutation: (...args: any[]) => mockBroadcastMessageMutation(...args),
}));

jest.mock('../../../services/TrackingLinkService', () => ({
  TrackingLinkService: jest.fn().mockImplementation(() => ({
    processExplicitLinksInContent: jest.fn(),
  })),
}));

// `transformTranslationsToArray` n'est PAS mocké ici : c'est lui qui rend la
// traduction observable dans la charge utile. Un mock rendant `[]` masquerait
// exactement le défaut mesuré.

// ─── Import after mocks ───────────────────────────────────────────────────────

import messageRoutes from '../../../routes/messages';

// ─── Constants ────────────────────────────────────────────────────────────────

const USER_ID = 'user-abc123';
const MSG_ID = '507f1f77bcf86cd799439011';
const CONV_ID = '507f1f77bcf86cd799439022';
const PART_ID = '507f1f77bcf86cd799439033';

const STALE_TRANSLATION = {
  fr: {
    text: 'le texte AVANT édition',
    translationModel: 'basic' as const,
    createdAt: new Date('2026-01-01T00:00:00Z'),
  },
};

const authContext = {
  type: 'registered' as const,
  userId: USER_ID,
  hasFullAccess: true,
  isAuthenticated: true,
  registeredUser: { id: USER_ID, username: 'alice', role: 'USER' },
};

// ─── Fake Prisma stateful ─────────────────────────────────────────────────────
//
// Une seule ligne, mutée par les écritures et relue par les lectures : la seule
// façon d'observer qu'une relecture placée AVANT l'invalidation rapporte les
// traductions d'avant.

type Row = Record<string, unknown>;

function buildStatefulPrisma() {
  const row: Row = {
    id: MSG_ID,
    conversationId: CONV_ID,
    senderId: PART_ID,
    content: 'the text BEFORE the edit',
    originalLanguage: 'en',
    isEdited: false,
    editedAt: null,
    deletedAt: null,
    translations: { ...STALE_TRANSLATION },
    validatedMentions: [],
  };

  const sender = {
    id: PART_ID,
    userId: USER_ID,
    displayName: 'alice',
    avatar: null,
    user: { username: 'alice' },
  };

  const apply = (data: Row) => Object.assign(row, data);

  return {
    row,
    client: {
      message: {
        findFirst: jest.fn<any>(async () => ({
          ...row,
          sender: { userId: USER_ID },
          attachments: [],
          conversation: { id: CONV_ID, participants: [{ userId: USER_ID }] },
        })),
        updateMany: jest.fn<any>(async ({ data }: any) => {
          apply(data);
          return { count: 1 };
        }),
        update: jest.fn<any>(async ({ data }: any) => {
          apply(data);
          return { ...row, sender };
        }),
        findUniqueOrThrow: jest.fn<any>(async () => ({ ...row, sender })),
      },
      participant: {
        findFirst: jest.fn<any>().mockResolvedValue({ id: PART_ID, conversationId: CONV_ID }),
        findMany: jest.fn<any>().mockResolvedValue([{ userId: USER_ID }]),
      },
      user: { findUnique: jest.fn<any>().mockResolvedValue({ role: 'USER' }) },
      messageAttachment: { findFirst: jest.fn<any>().mockResolvedValue(null) },
      conversation: {
        findUnique: jest.fn<any>().mockResolvedValue({ deletedAt: null, encryptionMode: null }),
        update: jest.fn<any>().mockResolvedValue({}),
        updateMany: jest.fn<any>().mockResolvedValue({ count: 1 }),
      },
    },
  };
}

async function buildApp() {
  mockAuthMiddleware.mockImplementation(async (req: any) => {
    req.authContext = authContext;
  });

  const prisma = buildStatefulPrisma();
  const app: FastifyInstance = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });

  app.decorate('prisma', prisma.client);
  app.decorate('translationService', {
    retranslateMessageAsync: jest.fn<any>().mockResolvedValue(undefined),
  });
  const io = { to: jest.fn().mockReturnValue({ emit: jest.fn() }) };
  app.decorate('socketIOHandler', { getManager: () => ({ getIO: () => io }) });
  app.decorate('mentionService', { createMentions: jest.fn() });
  app.decorate('notificationService', { createMentionNotificationsBatch: jest.fn() });

  await messageRoutes(app);
  await app.ready();
  return { app, prisma };
}

const edit = (app: FastifyInstance, payload: Record<string, unknown>) =>
  app.inject({ method: 'PUT', url: '/messages/' + MSG_ID, payload });

// ─── Tests ────────────────────────────────────────────────────────────────────

const retranslate = (app: FastifyInstance) =>
  (app as unknown as { translationService: { retranslateMessageAsync: jest.Mock } }).translationService.retranslateMessageAsync;

describe('PUT /messages/:messageId — la langue se change en modifiant le message (#24359)', () => {
  beforeEach(() => mockBroadcastMessageMutation.mockClear());

  it('écrit la langue déclarée, canonicalisée, dans la même écriture que le contenu', async () => {
    const { app, prisma } = await buildApp();

    const res = await edit(app, { content: 'the text AFTER the edit', originalLanguage: 'pt-BR' });

    expect(res.statusCode).toBe(200);
    expect(prisma.client.message.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ originalLanguage: 'pt' }) })
    );
    expect(prisma.row.originalLanguage).toBe('pt');
    await app.close();
  });

  it('retraduit depuis la langue déclarée, pas depuis celle d\'avant', async () => {
    const { app } = await buildApp();

    await edit(app, { content: 'the text AFTER the edit', originalLanguage: 'es' });

    expect(retranslate(app)).toHaveBeenCalledWith(MSG_ID, expect.objectContaining({ originalLanguage: 'es' }));
    await app.close();
  });

  it('diffuse la ligne qui porte la langue déclarée', async () => {
    const { app } = await buildApp();

    await edit(app, { content: 'the text AFTER the edit', originalLanguage: 'es' });

    const broadcast = mockBroadcastMessageMutation.mock.calls[0][0] as { payload: { originalLanguage: string } };
    expect(broadcast.payload.originalLanguage).toBe('es');
    await app.close();
  });

  it('sans langue déclarée, ne réécrit pas la colonne et retraduit depuis la langue stockée', async () => {
    const { app, prisma } = await buildApp();

    await edit(app, { content: 'the text AFTER the edit' });

    const data = (prisma.client.message.updateMany.mock.calls[0][0] as { data: Record<string, unknown> }).data;
    expect(data).not.toHaveProperty('originalLanguage');
    expect(prisma.row.originalLanguage).toBe('en');
    expect(retranslate(app)).toHaveBeenCalledWith(MSG_ID, expect.objectContaining({ originalLanguage: 'en' }));
    await app.close();
  });
});
