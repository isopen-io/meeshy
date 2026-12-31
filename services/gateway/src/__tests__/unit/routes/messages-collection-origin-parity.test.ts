/**
 * L'ORIGINE DU TEXTE SORT PAR TOUTES LES PORTES DE LA COLLECTION (#21294).
 *
 * `GET /messages/:id` et `message:new` servaient `origin` ; la liste, la
 * recherche d'une conversation, les épinglés et le delta `/sync` le lisaient
 * ou non, mais ne le recopiaient pas jusqu'au fil. Un texte collé perdait
 * donc son marqueur dès qu'on rechargeait le fil. Les témoins passent par la
 * sérialisation réelle (fast-json-stringify sur le schéma de la route).
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import Fastify, { FastifyInstance } from 'fastify';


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

import fastJsonStringify from 'fast-json-stringify';
import { messageSchema } from '@meeshy/shared/types/api-schemas';
import { mapMessageRowForList } from '../../../routes/conversations/messages-list-query';
import { nativeSearchReads } from '../../helpers/raw-aggregate';
import { registerMessagesRoutes } from '../../../routes/conversations/messages';

const CONV_ID = '507f1f77bcf86cd799439101';
const USER_ID = '507f1f77bcf86cd799439122';
const SENDER_PARTICIPANT_ID = '507f1f77bcf86cd799439133';
const SENDER_USER_ID = '507f1f77bcf86cd799439144';
const MESSAGE_ID = '507f1f77bcf86cd799439255';

function buildApp(): { app: FastifyInstance; prisma: any } {
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  (app as any).socketIOHandler = { getManager: () => null };
  (app as any).notificationService = null;

  const senderParticipant = {
    id: SENDER_PARTICIPANT_ID,
    userId: SENDER_USER_ID,
    displayName: 'Alice',
    avatar: null,
    type: 'member',
    user: { id: SENDER_USER_ID, username: 'alice', displayName: 'Alice', avatar: null, isOnline: false, firstName: null, lastName: null },
  };

  const rows = () => prisma.message.findMany();
  const prisma: any = {
    participant: {
      // Le LECTEUR — distinct de l'expéditeur — pour `loadReaderHistoryFloor`.
      findFirst: jest.fn().mockResolvedValue({ id: 'reader-part-id', userId: USER_ID, isActive: true }),
    },
    message: {
      count: jest.fn().mockResolvedValue(1),
      aggregateRaw: jest.fn(async (args: any) => { const found = await rows(); return nativeSearchReads(() => found).messages(args); }),
      findFirst: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([
        {
          id: MESSAGE_ID,
          conversationId: CONV_ID,
          // La FK brute, telle que stockée : c'est un `Participant.id`.
          senderId: SENDER_PARTICIPANT_ID,
          content: 'bonjour',
          origin: 'pasted',
          originalLanguage: 'fr',
          messageType: 'text',
          editedAt: null,
          deletedAt: null,
          replyToId: null,
          forwardedFromId: null,
          forwardedFromConversationId: null,
          pinnedAt: new Date('2026-08-20T10:00:00.000Z'),
          pinnedBy: SENDER_PARTICIPANT_ID,
          isViewOnce: false,
          isBlurred: false,
          ephemeralDuration: null,
          expiresAt: null,
          effectFlags: 0,
          translations: null,
          metadata: null,
          createdAt: new Date('2026-08-20T10:00:00.000Z'),
          updatedAt: new Date('2026-08-20T10:00:00.000Z'),
          sender: senderParticipant,
          attachments: [],
          _count: { reactions: 0, replies: 0 },
        },
      ]),
    },
  };

  const authMiddleware = async (req: any) => {
    req.authContext = {
      type: 'registered', isAuthenticated: true, isAnonymous: false,
      userId: USER_ID, registeredUser: { id: USER_ID, role: 'USER' },
    };
  };

  registerMessagesRoutes(app, prisma, {} as any, authMiddleware, authMiddleware);
  return { app, prisma };
}

const listRow = (overrides: Record<string, unknown>) => ({
  id: MESSAGE_ID,
  conversationId: CONV_ID,
  senderId: SENDER_PARTICIPANT_ID,
  content: 'collé',
  originalLanguage: 'fr',
  messageType: 'text',
  messageSource: 'user',
  createdAt: new Date('2026-12-02T10:00:00Z'),
  updatedAt: new Date('2026-12-02T10:00:00Z'),
  attachments: [],
  sender: null,
  ...overrides,
});

const listCtx = {
  includeTranslations: false,
  includeReplies: false,
  hasLanguageFilter: false,
  languageFilter: undefined,
  currentParticipantId: SENDER_PARTICIPANT_ID,
  readStatusMap: new Map(),
  senderPresenceVis: new Map(),
  listMissingEntry: 'hide',
  consumptionMap: new Map(),
  ephemeralDeadlines: new Map(),
} as never;

const listWire = (overrides: Record<string, unknown>) =>
  JSON.parse(fastJsonStringify(messageSchema as never)(mapMessageRowForList(listRow(overrides) as never, listCtx)));

describe('GET .../messages — la liste sert l’origine du texte (#21294)', () => {
  it.each(['pasted', 'forwarded', 'typed', 'captured', 'imported'])('sert origin=%s', (origin) => {
    expect(listWire({ origin }).origin).toBe(origin);
  });

  it('n’invente aucune origine pour un message ancien', () => {
    expect(listWire({}).origin ?? null).toBeNull();
    expect(listWire({ origin: null }).origin ?? null).toBeNull();
  });

  it('garde l’origine, la nature et l’appel d’une pièce à côté de celle du texte', () => {
    const wire = listWire({
      origin: 'pasted',
      attachments: [{
        id: 'att-1', messageId: MESSAGE_ID, mimeType: 'audio/mp4', fileUrl: 'v.m4a', fileName: 'v.m4a',
        origin: 'captured', audioKind: 'voicemail', voicemailCallId: '6b0f9bcbfb94e43baf489723', capturedInApp: true,
      }],
    });
    expect(wire.origin).toBe('pasted');
    expect(wire.attachments[0]).toMatchObject({
      origin: 'captured', audioKind: 'voicemail', voicemailCallId: '6b0f9bcbfb94e43baf489723', capturedInApp: true,
    });
  });
});

describe('recherche et épinglés servent l’origine du texte (#21294)', () => {
  beforeEach(() => {
    mockResolveConversationId.mockResolvedValue(CONV_ID);
    mockCanAccessConversation.mockResolvedValue(true);
  });

  it('GET .../pinned-messages sert origin', async () => {
    const { app, prisma } = buildApp();
    await app.ready();
    try {
      const res = await app.inject({ method: 'GET', url: `/conversations/${CONV_ID}/pinned-messages` });
      expect(res.statusCode).toBe(200);
      expect(JSON.parse(res.payload).data[0].origin).toBe('pasted');
      const selects = prisma.message.findMany.mock.calls.map((call: any[]) => call[0]?.select).filter(Boolean);
      expect(selects.some((select: any) => select.content === true && select.origin === true)).toBe(true);
    } finally {
      await app.close();
    }
  });

  it('GET .../messages/search charge et sert origin', async () => {
    const { app, prisma } = buildApp();
    await app.ready();
    try {
      const res = await app.inject({ method: 'GET', url: `/conversations/${CONV_ID}/messages/search?q=bonjour` });
      expect(res.statusCode).toBe(200);
      expect(JSON.parse(res.payload).data[0].origin).toBe('pasted');
      const selects = prisma.message.findMany.mock.calls.map((call: any[]) => call[0]?.select).filter(Boolean);
      expect(selects.some((select: any) => select.content === true && select.origin === true)).toBe(true);
    } finally {
      await app.close();
    }
  });
});
