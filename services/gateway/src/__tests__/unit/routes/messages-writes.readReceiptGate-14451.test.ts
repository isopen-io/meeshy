/**
 * #14451 — `POST /attachments/:id/status` : en 1:1, un statut d'attachement
 * (écouté/vu/…) ne part à la room de conversation que si le lecteur
 * franchit la loi `dm.readReceipts`. Gaté : sa seule room personnelle.
 * Niveau suffisant : la room de conversation.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import Fastify, { FastifyInstance } from 'fastify';
import type { RelationLevel } from '@meeshy/shared/types/relation';
import { ADULT_BIRTH, messagingWorld } from '../../helpers/messaging-circle-world';

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ error: jest.fn(), warn: jest.fn(), info: jest.fn() }) },
}));

const mockAuthMiddleware = jest.fn();
jest.mock('../../../middleware/auth', () => ({
  createUnifiedAuthMiddleware: () => mockAuthMiddleware,
  isRegisteredUser: (ctx: any) => ctx?.type === 'registered',
}));

jest.mock('../../../services/attachments/index', () => ({
  AttachmentService: jest.fn().mockImplementation(() => ({
    deleteAttachment: jest.fn().mockResolvedValue(undefined),
  })),
}));

jest.mock('../../../services/attachments/attachmentIncludes', () => ({
  attachmentMediaSelect: {},
  attachmentFullSelect: {},
  attachmentForwardPreviewSelect: {},
}));

jest.mock('../../../services/message-translation/MessageTranslationService', () => ({
  MessageTranslationService: jest.fn().mockImplementation(() => ({})),
}));

jest.mock('../../../utils/translation-transformer', () => ({
  transformTranslationsToArray: jest.fn().mockReturnValue([]),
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
  MessageStatusDetailsQuerySchema: {},
  AttachmentStatusBodySchema: {},
}));

jest.mock('../../../services/MessageReadStatusService', () => ({
  MessageReadStatusService: jest.fn().mockImplementation(() => ({
    getUnreadCount: jest.fn().mockResolvedValue(3),
    markMessagesAsRead: jest.fn().mockResolvedValue(undefined),
    recordMessageLanguageView: jest.fn().mockResolvedValue(undefined),
    getLatestMessageSummary: jest.fn().mockResolvedValue({ readCount: 1 }),
    getMessageStatusDetails: jest.fn().mockResolvedValue({ statuses: [], pagination: {} }),
    getAttachmentStatusDetails: jest.fn().mockResolvedValue({ statuses: [], pagination: {} }),
    markAudioAsListened: jest.fn().mockResolvedValue(undefined),
    markVideoAsWatched: jest.fn().mockResolvedValue(undefined),
    markImageAsViewed: jest.fn().mockResolvedValue(undefined),
    markAttachmentAsDownloaded: jest.fn().mockResolvedValue(undefined),
  })),
}));

import messageRoutes from '../../../routes/messages';

const USER_ID = 'user-abc123';
const OTHER_ID = 'user-other123';
const CONV_ID = '507f1f77bcf86cd799439022';
const PART_ID = '507f1f77bcf86cd799439033';
const OTHER_P = '507f1f77bcf86cd799439034';
const ATTACHMENT_ID = '507f1f77bcf86cd799439044';
const MSG_ID = '507f1f77bcf86cd799439011';
const PENDING_AT = new Date('2026-12-01T09:00:00Z');

const mockAuthContext = {
  type: 'registered' as const,
  userId: USER_ID,
  hasFullAccess: true,
  isAuthenticated: true,
  registeredUser: { id: USER_ID, username: 'alice', role: 'USER' },
};

const mockAttachment = {
  id: ATTACHMENT_ID,
  messageId: MSG_ID,
  message: {
    id: MSG_ID,
    conversationId: CONV_ID,
    createdAt: new Date('2026-07-01T00:00:00Z'),
    conversation: { participants: [{ id: PART_ID, userId: USER_ID }] },
  },
};

async function buildApp(options: { level?: RelationLevel | null; pending?: boolean } = {}) {
  mockAuthMiddleware.mockImplementation(async (req: any) => {
    req.authContext = mockAuthContext;
  });

  const world = messagingWorld({
    links: options.level ? [[USER_ID, OTHER_ID, options.level]] : [],
    users: [
      { id: USER_ID, birthDate: ADULT_BIRTH },
      { id: OTHER_ID, birthDate: ADULT_BIRTH },
    ],
    communityMembers: [],
    participants: [
      { id: PART_ID, conversationId: CONV_ID, userId: USER_ID, isActive: true, bannedAt: null, joinedAt: new Date('2026-01-01T00:00:00Z'), shareLinkId: null, messageRequestAt: options.pending ? PENDING_AT : null },
      { id: OTHER_P, conversationId: CONV_ID, userId: OTHER_ID, isActive: true, bannedAt: null, joinedAt: new Date('2026-01-01T00:00:00Z'), shareLinkId: null, messageRequestAt: null },
    ],
    conversations: [{ id: CONV_ID, type: 'direct' }],
  });

  const rooms: string[] = [];
  const emits: Array<{ event: string; payload: unknown }> = [];
  const manager = {
    getIO: () => ({
      to: (room: string) => {
        rooms.push(room);
        return { emit: (event: string, payload: unknown) => { emits.push({ event, payload }); } };
      },
    }),
  };

  const app: FastifyInstance = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  app.decorate('prisma', {
    ...world.prisma,
    message: { findFirst: jest.fn().mockResolvedValue({ id: MSG_ID, conversationId: CONV_ID }) },
    userMessageDeletion: { findMany: jest.fn().mockResolvedValue([]) },
    messageAttachment: { findFirst: jest.fn().mockResolvedValue(mockAttachment) },
    conversationShareLink: { findUnique: jest.fn().mockResolvedValue(null) },
    userPreferences: { findMany: jest.fn().mockResolvedValue([]) },
    userPreference: { findMany: jest.fn().mockResolvedValue([]) },
  });
  app.decorate('translationService', { retranslateMessageAsync: jest.fn().mockResolvedValue(undefined) });
  app.decorate('socketIOHandler', { getManager: () => manager });
  await messageRoutes(app);
  await app.ready();
  return { app, rooms, emits };
}

const postStatus = (app: FastifyInstance) =>
  app.inject({ method: 'POST', url: `/attachments/${ATTACHMENT_ID}/status`, payload: { action: 'listened', complete: true } });

describe('POST /attachments/:id/status — la loi dm.readReceipts (#14451)', () => {
  it('PUBLIC : la room personnelle seule', async () => {
    const { app, rooms } = await buildApp({ level: null });
    const res = await postStatus(app);
    await app.close();

    expect(res.statusCode).toBe(200);
    expect(rooms).toEqual([`user:${USER_ID}`]);
  });

  it('demande en attente à ACQUAINTANCE : la room personnelle seule', async () => {
    const { app, rooms } = await buildApp({ level: 'ACQUAINTANCE', pending: true });
    const res = await postStatus(app);
    await app.close();

    expect(res.statusCode).toBe(200);
    expect(rooms).toEqual([`user:${USER_ID}`]);
  });

  it('ACQUAINTANCE : la room de conversation', async () => {
    const { app, rooms } = await buildApp({ level: 'ACQUAINTANCE' });
    const res = await postStatus(app);
    await app.close();

    expect(res.statusCode).toBe(200);
    expect(rooms).toEqual([`conversation:${CONV_ID}`]);
  });
});
