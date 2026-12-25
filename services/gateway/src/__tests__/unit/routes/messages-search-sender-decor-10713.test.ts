/**
 * #10713 — la RECHERCHE de messages (`GET /conversations/:id/messages/search`)
 * sert le contour ÉQUIPÉ de l'AUTEUR, comme la liste, `message:new` et le
 * détail : `sender.profileDecor.avatarRing`. Son `select` ne charge pas
 * `equippedAvatarRing` sur l'utilisateur imbriqué et sa projection reconstruit
 * l'expéditeur à la main, sans décor : une bulle trouvée par son contenu perd
 * le contour que la liste venait de recevoir. Charge ADDITIVE : sans contour,
 * sans compte, ou contour sorti du registre ⇒ aucune clé. La colonne brute
 * ne part jamais.
 *
 * Deux témoins, parce qu'un double Prisma rend ce qu'on lui dit quel que soit
 * le `select` : un témoin de VALEUR sur la réponse, un témoin de PROJECTION
 * sur la requête qui l'a produite (le double projette chaque ligne par le
 * `select` reçu, comme en base).
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import Fastify, { FastifyInstance } from 'fastify';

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

import { registerMessagesRoutes } from '../../../routes/conversations/messages';

const CONV_ID = '507f1f77bcf86cd799439101';
const USER_ID = '507f1f77bcf86cd799439122';
const READER = '507f1f77bcf86cd799439133';
const AUTHOR = '507f1f77bcf86cd799439144';
const MSG_ID = '507f1f77bcf86cd799439301';

type Row = Record<string, unknown>;

const senderFor = (equippedAvatarRing: string | null | undefined, withAccount = true): Row =>
  withAccount
    ? {
        id: AUTHOR,
        userId: 'u-author',
        displayName: 'Ada',
        avatar: null,
        type: 'member',
        user: {
          id: 'u-author',
          username: 'ada',
          displayName: 'Ada',
          avatar: null,
          isOnline: false,
          ...(equippedAvatarRing === undefined ? {} : { equippedAvatarRing }),
        },
      }
    : { id: AUTHOR, userId: null, displayName: 'Invité', avatar: null, type: 'anonymous', user: null };

const messageRow = (equippedAvatarRing: string | null | undefined, withAccount = true): Row => ({
  id: MSG_ID,
  conversationId: CONV_ID,
  senderId: AUTHOR,
  content: 'bonjour le monde',
  originalLanguage: 'fr',
  messageType: 'text',
  isBlurred: false,
  isViewOnce: false,
  maxViewOnceCount: null,
  viewOnceCount: 0,
  effectFlags: 0,
  ephemeralDuration: null,
  expiresAt: null,
  deletedAt: null,
  createdAt: new Date(Date.now() - 60_000),
  translations: null,
  metadata: null,
  replyToId: null,
  attachments: [],
  sender: senderFor(equippedAvatarRing, withAccount),
});

/** Projection à la manière de Prisma : un `select` ne rend QUE ses clés. */
const projected = (row: Row, select: Record<string, unknown> | undefined): Row => {
  if (!select) return row;
  return Object.fromEntries(
    Object.entries(select).flatMap(([key, wanted]) => {
      if (!(key in row)) return [];
      const value = row[key];
      const nested = (wanted as { select?: Record<string, unknown> })?.select;
      if (nested && Array.isArray(value)) return [[key, value.map((item) => projected(item as Row, nested))]];
      if (nested && value && typeof value === 'object') return [[key, projected(value as Row, nested)]];
      return [[key, value]];
    }),
  );
};

function buildApp(equippedAvatarRing: string | null | undefined, withAccount = true): FastifyInstance {
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  (app as any).socketIOHandler = { getManager: () => null };
  (app as any).notificationService = null;

  const prisma: any = {
    participant: {
      findFirst: jest.fn().mockResolvedValue({ id: READER, userId: USER_ID, isActive: true }),
      findMany: jest.fn().mockResolvedValue([]),
    },
    userMessageDeletion: { findMany: async () => [] },
    message: {
      findFirst: jest.fn().mockResolvedValue(null),
      count: jest.fn().mockResolvedValue(0),
      findMany: jest.fn(async ({ where, select }: { where: Record<string, any>; select?: Record<string, unknown> }) => {
        const rows = JSON.stringify(where ?? {}).includes('"NOT"') ? [] : [messageRow(equippedAvatarRing, withAccount)];
        return rows.map((row) => projected(row, select));
      }),
    },
    messageStatusEntry: { findMany: jest.fn().mockResolvedValue([]) },
    user: {
      findFirst: jest.fn().mockResolvedValue({
        systemLanguage: 'fr', regionalLanguage: null, customDestinationLanguage: null, deviceLocale: null,
      }),
    },
    reaction: { findMany: jest.fn().mockResolvedValue([]) },
    attachmentStatusEntry: { findMany: jest.fn().mockResolvedValue([]) },
    postComment: { findMany: jest.fn().mockResolvedValue([]) },
    post: { findMany: jest.fn().mockResolvedValue([]) },
  };

  const authMiddleware = async (req: any) => {
    req.authContext = {
      type: 'registered', isAuthenticated: true, isAnonymous: false,
      userId: USER_ID, registeredUser: { id: USER_ID, role: 'USER' },
    };
  };

  registerMessagesRoutes(app, prisma, {} as any, authMiddleware, authMiddleware);
  (app as any).prismaDouble = prisma;
  return app;
}

async function search(equippedAvatarRing: string | null | undefined, withAccount = true) {
  const app = buildApp(equippedAvatarRing, withAccount);
  await app.ready();
  try {
    const res = await app.inject({ method: 'GET', url: `/conversations/${CONV_ID}/messages/search?q=bonjour` });
    expect(res.statusCode).toBe(200);
    return { body: res.json(), prisma: (app as any).prismaDouble as any };
  } finally {
    await app.close();
  }
}

describe('#10713 — la recherche sert le contour de l’auteur', () => {
  beforeEach(() => {
    mockResolveConversationId.mockResolvedValue(CONV_ID);
    mockCanAccessConversation.mockResolvedValue(true);
  });

  it('sert sender.profileDecor.avatarRing résolu au registre, jamais la colonne brute', async () => {
    const { body } = await search('contours-essentiels/filet');
    expect(body.data[0].sender.profileDecor).toEqual({
      avatarRing: { pack: 'contours-essentiels', item: 'filet', origin: 'builtin', contract: null },
    });
    expect(JSON.stringify(body)).not.toContain('equippedAvatarRing');
  });

  it('demande equippedAvatarRing au chargement de l’expéditeur', async () => {
    const { prisma } = await search('contours-essentiels/filet');
    const calls = (prisma.message.findMany as jest.Mock).mock.calls as Array<[{ select?: any }]>;
    const [call] = calls;
    expect(call?.select?.sender?.select?.user?.select).toMatchObject({ equippedAvatarRing: true });
  });

  it('sans contour équipé, aucune clé — l’avatar d’avant, sans erreur', async () => {
    const { body } = await search(null);
    expect(body.data[0].sender).not.toHaveProperty('profileDecor');
  });

  it('un contour sorti du registre ne sert aucune clé', async () => {
    const { body } = await search('disparu/rien');
    expect(body.data[0].sender).not.toHaveProperty('profileDecor');
  });

  it('un auteur sans compte ne porte aucun décor', async () => {
    const { body } = await search(undefined, false);
    expect(body.data[0].sender).not.toHaveProperty('profileDecor');
  });
});
