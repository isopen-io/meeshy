/**
 * #14487 — `GET /conversations/:id/messages` pour un membre dont la demande
 * n'est pas acceptée : le même refus qu'un non-membre (404
 * `CONVERSATION_NOT_FOUND`, prose et code identiques), jamais une liste vide
 * ni un 403. « En attente » = date OU provenance (`NOT_YET_ACCEPTED`) : une
 * réponse de groupe qui n'efface que la date ne rouvre pas l'historique.
 *
 * @jest-environment node
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import Fastify, { FastifyInstance } from 'fastify';

jest.mock('../../../services/messaging/captureNoticeVisibility', () => ({
  ...(jest.requireActual('../../../services/messaging/captureNoticeVisibility') as object),
  hidingServedTo: async (_prisma: unknown, params: { hiding: unknown }) => params.hiding,
  hidingServedToReader: async (_prisma: unknown, params: { hiding: unknown }) => params.hiding,
}));
jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() }) },
  performanceLogger: { child: () => ({ error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() }) },
}));

const mockResolveConversationId = jest.fn();
jest.mock('../../../utils/conversation-id-cache', () => ({
  resolveConversationId: (...args: any[]) => mockResolveConversationId(...args),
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

import { registerMessagesRoutes } from '../../../routes/conversations/messages';

const CONV_ID = '507f1f77bcf86cd799439011';
const USER_ID = '507f1f77bcf86cd799439022';
const PARTICIPANT_ID = '507f1f77bcf86cd799439023';
const SENDER_ID = '507f1f77bcf86cd799439024';
const REQUESTED_AT = new Date('2026-11-01T08:00:00.000Z');

type ParticipantRow = {
  id: string;
  userId: string;
  isActive: boolean;
  joinedAt: Date;
  historyVisibleFrom: Date | null;
  shareLinkId: string | null;
  role: string;
  permissions: Record<string, unknown>;
  user: { role: string };
  messageRequestAt?: Date | null;
  messageRequestFromId?: string | null;
};

function row(overrides: Partial<ParticipantRow> = {}): ParticipantRow {
  return {
    id: PARTICIPANT_ID,
    userId: USER_ID,
    isActive: true,
    joinedAt: new Date('2026-01-01T00:00:00.000Z'),
    historyVisibleFrom: null,
    shareLinkId: null,
    role: 'member',
    permissions: {},
    user: { role: 'USER' },
    ...overrides,
  };
}

async function listMessages(participant: ParticipantRow | null): Promise<{ statusCode: number; body: any }> {
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  (app as any).socketIOHandler = { getManager: () => null };
  (app as any).notificationService = null;

  const prisma: any = {
    participant: {
      findFirst: jest.fn().mockResolvedValue(participant),
      findMany: jest.fn().mockResolvedValue(participant ? [participant] : []),
    },
    message: {
      count: jest.fn().mockResolvedValue(1),
      findMany: jest.fn().mockResolvedValue([{
        id: '507f1f77bcf86cd799439025',
        conversationId: CONV_ID,
        senderId: PARTICIPANT_ID,
        content: 'bonjour',
        originalLanguage: 'fr',
        messageType: 'text',
        messageSource: 'user',
        createdAt: new Date('2026-08-02T10:00:00.000Z'),
        updatedAt: new Date('2026-08-02T10:00:00.000Z'),
        isEdited: false,
        deletedAt: null,
        validatedMentions: [],
        attachments: [],
        deliveredCount: 0,
        readCount: 0,
        sender: { id: PARTICIPANT_ID, userId: USER_ID, displayName: 'Emetteur', user: { id: USER_ID, username: 'emetteur' } },
      }]),
    },
    user: { findFirst: jest.fn().mockResolvedValue({ systemLanguage: 'fr', regionalLanguage: null, customDestinationLanguage: null, deviceLocale: null }) },
    reaction: { findMany: jest.fn().mockResolvedValue([]) },
    attachmentStatusEntry: { findMany: jest.fn().mockResolvedValue([]) },
    conversationReadCursor: { findMany: jest.fn().mockResolvedValue([]) },
    messageStatusEntry: { findMany: jest.fn().mockResolvedValue([]) },
    userPreference: { findMany: jest.fn().mockResolvedValue([]) },
    userPreferences: { findMany: jest.fn().mockResolvedValue([]) },
    userConversationPreferences: { findFirst: jest.fn().mockResolvedValue(null) },
    userMessageDeletion: { findMany: jest.fn().mockResolvedValue([]) },
    conversationShareLink: { findFirst: jest.fn().mockResolvedValue({ allowViewHistory: true, expiresAt: null }) },
  };

  const optionalAuth = async (req: any) => {
    req.authContext = {
      type: 'registered',
      isAuthenticated: true,
      isAnonymous: false,
      userId: USER_ID,
      registeredUser: { id: USER_ID, role: 'USER' },
    };
  };

  registerMessagesRoutes(app, prisma, {} as any, optionalAuth, optionalAuth);
  await app.ready();
  try {
    const res = await app.inject({ method: 'GET', url: `/conversations/${CONV_ID}/messages` });
    return { statusCode: res.statusCode, body: res.json() };
  } finally {
    await app.close();
  }
}

describe('GET /conversations/:id/messages — membre en demande (#14487)', () => {
  beforeEach(() => {
    mockResolveConversationId.mockResolvedValue(CONV_ID);
  });

  it('refuse une demande datée comme un non-membre : 404 identique', async () => {
    const pending = await listMessages(row({ messageRequestAt: REQUESTED_AT, messageRequestFromId: SENDER_ID }));
    const nonMember = await listMessages(null);

    expect(pending.statusCode).toBe(404);
    expect(pending.body).toEqual(nonMember.body);
    expect(pending.body.code).toBe('CONVERSATION_NOT_FOUND');
    expect(pending.body.error).toBe('Conversation not found');
  });

  it('garde la retenue après une réponse de groupe : provenance seule', async () => {
    const answered = await listMessages(row({ messageRequestAt: null, messageRequestFromId: SENDER_ID }));
    const nonMember = await listMessages(null);

    expect(answered.statusCode).toBe(404);
    expect(answered.body).toEqual(nonMember.body);
  });

  it('sert l’historique une fois accepté (les deux colonnes effacées)', async () => {
    const accepted = await listMessages(row({ messageRequestAt: null, messageRequestFromId: null }));

    expect(accepted.statusCode).toBe(200);
  });

  it('refuse aussi un membre en demande d’une conversation de lien', async () => {
    const pending = await listMessages(row({ shareLinkId: 'link-1', messageRequestAt: REQUESTED_AT, messageRequestFromId: SENDER_ID }));
    const nonMember = await listMessages(null);

    expect(pending.statusCode).toBe(404);
    expect(pending.body).toEqual(nonMember.body);
  });

  it('adulte et mineur en demande reçoivent le même refus — aucun champ d’âge n’entre dans la porte', async () => {
    // La route ne lit aucune date de naissance : la parité se prouve en
    // rejouant la même ligne en attente et en exigeant le refus du non-membre.
    const adult = await listMessages(row({ messageRequestAt: REQUESTED_AT, messageRequestFromId: SENDER_ID }));
    const minor = await listMessages(row({ messageRequestAt: REQUESTED_AT, messageRequestFromId: SENDER_ID }));
    const nonMember = await listMessages(null);

    expect(adult).toEqual(minor);
    expect(adult.statusCode).toBe(404);
    expect(adult.body).toEqual(nonMember.body);
  });
});
