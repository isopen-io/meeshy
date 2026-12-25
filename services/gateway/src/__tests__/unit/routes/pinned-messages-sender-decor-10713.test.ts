/**
 * #10713 — la liste des ÉPINGLES (`GET /conversations/:id/pinned-messages`)
 * sert le contour ÉQUIPÉ de l'AUTEUR, comme la liste, `message:new`, le
 * détail et la recherche : `sender.profileDecor.avatarRing`. Son `select`
 * ne charge pas `equippedAvatarRing` sur l'utilisateur imbriqué et sa
 * projection reconstruit l'expéditeur à la main, sans décor : une épingle
 * affichée perd le contour que la liste venait de recevoir. Charge
 * ADDITIVE : sans contour, sans compte, ou contour sorti du registre ⇒
 * aucune clé. La colonne brute ne part jamais.
 *
 * Deux témoins, parce qu'un double Prisma rend ce qu'on lui dit quel que
 * soit le `select` : un témoin de VALEUR sur la réponse, un témoin de
 * PROJECTION sur la requête qui l'a produite (le double projette chaque
 * ligne par le `select` reçu, comme en base).
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import Fastify, { FastifyInstance } from 'fastify';

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() }) },
  performanceLogger: { child: () => ({ error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() }) },
}));

const mockResolveConversationId = jest.fn<any>();
jest.mock('../../../utils/conversation-id-cache', () => ({
  resolveConversationId: (...args: any[]) => mockResolveConversationId(...args),
}));

const mockCanAccessConversation = jest.fn<any>();
jest.mock('../../../routes/conversations/utils/access-control', () => ({
  ...(jest.requireActual('../../../routes/conversations/utils/access-control') as Record<string, unknown>),
  canAccessConversation: (...args: any[]) => mockCanAccessConversation(...args),
}));

jest.mock('../../../services/PresenceVisibilityService', () => ({
  getPresenceVisibilityService: () => ({
    resolveForTargets: jest.fn<any>().mockResolvedValue(new Map()),
  }),
}));

import { registerMessagePinRoutes } from '../../../routes/conversations/messages-pin';

const CONV_ID = '507f1f77bcf86cd799439101';
const USER_ID = '507f1f77bcf86cd799439122';
const MSG_ID = '507f1f77bcf86cd799439133';

type Row = Record<string, unknown>;

const senderFor = (equippedAvatarRing: string | null | undefined, withAccount = true): Row =>
  withAccount
    ? {
        id: 'participant-1',
        userId: USER_ID,
        displayName: 'Alice',
        avatar: null,
        type: 'member',
        user: {
          id: USER_ID,
          username: 'alice',
          firstName: 'Alice',
          lastName: null,
          displayName: 'Alice',
          avatar: null,
          isOnline: true,
          ...(equippedAvatarRing === undefined ? {} : { equippedAvatarRing }),
        },
      }
    : { id: 'participant-1', userId: null, displayName: 'Invité', avatar: null, type: 'anonymous', user: null };

const pinnedRow = (equippedAvatarRing: string | null | undefined, withAccount = true): Row => ({
  id: MSG_ID,
  conversationId: CONV_ID,
  senderId: 'participant-1',
  content: 'Rappel : réunion déplacée',
  originalLanguage: 'fr',
  messageType: 'text',
  editedAt: null,
  deletedAt: null,
  replyToId: null,
  forwardedFromId: null,
  forwardedFromConversationId: null,
  pinnedAt: new Date('2026-09-01T11:00:00.000Z'),
  pinnedBy: USER_ID,
  isViewOnce: false,
  isBlurred: false,
  expiresAt: null,
  effectFlags: 0,
  translations: null,
  createdAt: new Date('2026-09-01T10:00:00.000Z'),
  updatedAt: new Date('2026-09-01T10:00:00.000Z'),
  metadata: null,
  sender: senderFor(equippedAvatarRing, withAccount),
  attachments: [],
  _count: { reactions: 0, replies: 0 },
});

/** Projection à la manière de Prisma : un `select` ne rend QUE ses clés. */
function projectBySelect(row: Row, select: unknown): Row {
  if (select === true || select === undefined) return { ...row };
  const spec = (select as { select?: Record<string, unknown> }).select ?? (select as Record<string, unknown>);
  return Object.entries(spec).reduce<Row>((acc, [key, wanted]) => {
    if (!(key in row)) return acc;
    if (wanted === true) return { ...acc, [key]: row[key] };
    const nested = (wanted as { select?: Record<string, unknown> })?.select;
    if (nested && Array.isArray(row[key])) return { ...acc, [key]: (row[key] as Row[]).map((item) => projectBySelect(item, wanted)) };
    if (nested && row[key] && typeof row[key] === 'object') return { ...acc, [key]: projectBySelect(row[key] as Row, wanted) };
    return acc;
  }, {});
}

function buildApp(equippedAvatarRing: string | null | undefined, withAccount = true): { app: FastifyInstance; captured: { select?: any } } {
  const captured: { select?: any } = {};
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  (app as any).socketIOHandler = { getManager: () => null };

  const prisma: any = {
    participant: {
      findFirst: jest.fn<any>().mockResolvedValue({
        id: 'reader-part-id',
        userId: USER_ID,
        isActive: true,
        role: 'member',
        joinedAt: new Date('2026-01-01T00:00:00.000Z'),
        shareLinkId: null,
        historyVisibleFrom: null,
        permissions: null,
        anonymousSession: null,
        user: null,
      }),
    },
    userConversationPreferences: { findFirst: jest.fn<any>().mockResolvedValue(null) },
    userMessageDeletion: { findMany: jest.fn<any>().mockResolvedValue([]) },
    message: {
      findMany: jest.fn<any>(async ({ select }: { select: Record<string, unknown> }) => {
        captured.select = select;
        return [projectBySelect(pinnedRow(equippedAvatarRing, withAccount), select)];
      }),
      count: jest.fn<any>().mockResolvedValue(1),
    },
  };

  const authMiddleware = async (req: any) => {
    req.authContext = {
      type: 'registered',
      isAuthenticated: true,
      isAnonymous: false,
      userId: USER_ID,
      registeredUser: { id: USER_ID, role: 'USER' },
    };
  };

  registerMessagePinRoutes(app, prisma, authMiddleware, (app as any).socketIOHandler);
  return { app, captured };
}

async function served(equippedAvatarRing: string | null | undefined, withAccount = true) {
  const { app, captured } = buildApp(equippedAvatarRing, withAccount);
  await app.ready();
  try {
    const res = await app.inject({ method: 'GET', url: `/conversations/${CONV_ID}/pinned-messages` });
    expect(res.statusCode).toBe(200);
    return { body: JSON.parse(res.payload), captured };
  } finally {
    await app.close();
  }
}

describe('#10713 — la liste des épingles sert le contour de l’auteur', () => {
  beforeEach(() => {
    mockResolveConversationId.mockResolvedValue(CONV_ID);
    mockCanAccessConversation.mockResolvedValue(true);
  });

  it('sert sender.profileDecor.avatarRing résolu au registre, jamais la colonne brute', async () => {
    const { body } = await served('contours-essentiels/filet');
    expect(body.data[0].sender.profileDecor).toEqual({
      avatarRing: { pack: 'contours-essentiels', item: 'filet', origin: 'builtin', contract: null },
    });
    expect(JSON.stringify(body)).not.toContain('equippedAvatarRing');
  });

  it('demande equippedAvatarRing au chargement de l’expéditeur', async () => {
    const { captured } = await served('contours-essentiels/filet');
    expect(captured.select?.sender?.select?.user?.select).toMatchObject({ equippedAvatarRing: true });
  });

  it('sans contour équipé, aucune clé — l’avatar d’avant, sans erreur', async () => {
    const { body } = await served(null);
    expect(body.data[0].sender).not.toHaveProperty('profileDecor');
  });

  it('un contour sorti du registre ne sert aucune clé', async () => {
    const { body } = await served('disparu/rien');
    expect(body.data[0].sender).not.toHaveProperty('profileDecor');
  });

  it('un auteur sans compte ne porte aucun décor', async () => {
    const { body } = await served(undefined, false);
    expect(body.data[0].sender).not.toHaveProperty('profileDecor');
  });
});
