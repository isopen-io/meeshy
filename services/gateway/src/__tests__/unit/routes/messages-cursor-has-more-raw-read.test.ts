/**
 * **UNE LECTURE PAR CURSEUR NE DIT « PLUS RIEN AVANT » QUE SI SA LECTURE BRUTE
 * LE PROUVE** (#22315).
 *
 * `GET /conversations/:id/messages?before=…` lit `limit + 1` lignes pour
 * MESURER `hasMore` sans payer de `count()`. Mais deux passes retirent ensuite,
 * POUR CE LECTEUR, les éphémères échus (#7451) et les réponses qui citent un
 * mort (#8630) — et `hasMore` se mesurait APRÈS, sur le tableau déjà réduit.
 *
 * La sonde partait donc avec la ligne retirée, et la pagination arrière
 * s'arrêtait sur un fil qui avait encore de l'historique. Deux conséquences
 * mesurées par l'audit de 279001f405 :
 *
 *  - les trois clients arrêtent de remonter trop tôt ;
 *  - le balayage `after` d'Android conclut `Sweep.Complete` et le fil garde un
 *    TROU silencieux (même classe que #19114).
 *
 * Et `nextCursor` venait du dernier rang SERVI : une page vidée par les
 * retraits le publiait `null`, ce qui BLOQUE un client qui n'avance que par le
 * curseur servi — d'où la seconde moitié du correctif.
 *
 * ## Pourquoi un fichier à part
 *
 * `messages-routes.test.ts` est DÉJÀ hors budget (4 328 lignes, inscrit à la
 * dette héritée de #4531) : *« ajouter à un fichier déjà hors budget est
 * interdit »*. Ces témoins naissent donc ici, comme leurs frères
 * `messages-first-page-has-more.test.ts` et `messages-collection-*.test.ts`.
 *
 * Ils montent la ROUTE RÉELLE par `app.inject` — pas un double du
 * sérialiseur : `cursorPagination` est une clé de PREMIER niveau que
 * fast-json-stringify déclare, et un témoin posé sur le handler ne verrait pas
 * ce qui en sort.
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


// ─── Import après les mocks ───────────────────────────────────────────────────

import { registerMessagesRoutes } from '../../../routes/conversations/messages';


const CONV_ID = '507f1f77bcf86cd799439101';
const USER_ID = '507f1f77bcf86cd799439122';
const PARTICIPANT_ID = '507f1f77bcf86cd799439133';
const CURSOR_ID = '507f1f77bcf86cd799439199';

/** `limit = 2`, le rang du constat : trois lignes lues, une retirée. */
const LIMIT = 2;

const idOf = (index: number) => `507f1f77bcf86cd7994392${String(index).padStart(2, '0')}`;

/**
 * Une ligne ÉPHÉMÈRE à durée déclarée — donc porteuse d'une échéance PAR
 * LECTEUR (`hasPerReaderEphemeralDeadline`), ce qui est la seule façon de faire
 * tomber une ligne dans la première passe de retrait.
 */
const flame = (index: number) => ({
  id: idOf(index),
  conversationId: CONV_ID,
  senderId: USER_ID,
  content: `m${index}`,
  originalLanguage: 'fr',
  messageType: 'text',
  ephemeralDuration: 60,
  effectFlags: 0,
  expiresAt: null,
  createdAt: new Date(`2026-09-0${9 - index}T00:00:00.000Z`),
  updatedAt: new Date(`2026-09-0${9 - index}T00:00:00.000Z`),
  translations: [],
  attachments: [],
  reactions: [],
});

/** Échue depuis plus que la grâce d'une heure : la ligne n'est plus servie. */
const expiredFor = (messageId: string) => ({
  messageId,
  participantId: PARTICIPANT_ID,
  ephemeralExpiresAt: new Date('2020-01-01T00:00:00.000Z'),
});

function buildApp(options: { readonly rows: number; readonly expired: readonly number[] }): FastifyInstance {
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  (app as any).socketIOHandler = { getManager: () => null };
  (app as any).notificationService = null;

  const rows = Array.from({ length: options.rows }, (_, i) => flame(i));

  const prisma: any = {
    participant: {
      findFirst: jest.fn().mockResolvedValue({ id: PARTICIPANT_ID, userId: USER_ID, isActive: true }),
      findMany: jest.fn().mockResolvedValue([]),
    },
    message: {
      // Le curseur `before` se résout en base (oracle d'horodatage fermé, #4177).
      findFirst: jest.fn().mockResolvedValue({ id: CURSOR_ID, createdAt: new Date('2026-09-10T00:00:00.000Z'), pinnedAt: null }),
      count: jest.fn().mockResolvedValue(options.rows),
      findMany: jest.fn().mockResolvedValue(rows),
    },
    user: {
      findFirst: jest.fn().mockResolvedValue({
        systemLanguage: 'fr', regionalLanguage: null, customDestinationLanguage: null, deviceLocale: null,
      }),
    },
    reaction: { findMany: jest.fn().mockResolvedValue([]) },
    attachmentStatusEntry: { findMany: jest.fn().mockResolvedValue([]) },
    messageStatusEntry: {
      findMany: jest.fn().mockResolvedValue(options.expired.map((index) => expiredFor(idOf(index)))),
    },
  };

  const authMiddleware = async (req: any) => {
    req.authContext = {
      type: 'registered', isAuthenticated: true, isAnonymous: false,
      userId: USER_ID, registeredUser: { id: USER_ID, role: 'USER' },
    };
  };

  registerMessagesRoutes(app, prisma, {} as any, authMiddleware, authMiddleware);
  return app;
}

async function pageAvant(options: { readonly rows: number; readonly expired: readonly number[] }) {
  const app = buildApp(options);
  await app.ready();
  try {
    const res = await app.inject({
      method: 'GET',
      url: `/conversations/${CONV_ID}/messages?limit=${LIMIT}&before=${CURSOR_ID}`,
    });
    const body = JSON.parse(res.body) as {
      data: readonly { id: string }[];
      cursorPagination: { hasMore: boolean; nextCursor: string | null };
    };
    return { status: res.statusCode, ...body };
  } finally {
    await app.close();
  }
}

describe('`hasMore` d’une lecture par curseur se mesure sur la lecture BRUTE (#22315)', () => {
  beforeEach(() => {
    mockResolveConversationId.mockResolvedValue(CONV_ID);
    mockCanAccessConversation.mockResolvedValue(true);
  });

  it('aucun retrait : le comportement est INCHANGÉ — la base des deux témoins suivants', async () => {
    const page = await pageAvant({ rows: LIMIT + 1, expired: [] });

    expect(page.status).toBe(200);
    expect(page.data.map((m) => m.id)).toEqual([idOf(0), idOf(1)]);
    expect(page.cursorPagination.hasMore).toBe(true);
    expect(page.cursorPagination.nextCursor).toBe(idOf(1));
  });

  it('UNE ligne retirée parmi les trois lues : `hasMore` reste VRAI — la sonde a été lue', async () => {
    // La ligne retirée est la SONDE (le rang `limit + 1`) : c'est le cas qui
    // faisait mentir la mesure, puisque le tableau réduit retombait à `limit`.
    const page = await pageAvant({ rows: LIMIT + 1, expired: [LIMIT] });

    expect(page.cursorPagination.hasMore).toBe(true);
    expect(page.data.map((m) => m.id)).toEqual([idOf(0), idOf(1)]);
    expect(page.cursorPagination.nextCursor).toBe(idOf(1));
  });

  it('DEUX lignes retirées sous la coupe : la page est vide, et elle dit quand même par où continuer', async () => {
    // X0 et X1 retirées, X2 (la sonde) vivante : la page SERVIE est vide, mais
    // de l'historique existe. Un `nextCursor` nul bloquerait net un client qui
    // n'avance que par le curseur servi — d'où les DEUX assertions.
    const page = await pageAvant({ rows: LIMIT + 1, expired: [0, 1] });

    expect(page.data).toHaveLength(0);
    expect(page.cursorPagination.hasMore).toBe(true);
    expect(page.cursorPagination.nextCursor).toBe(idOf(1));
  });

  it('une page BRUTE non pleine ne prétend pas avoir une suite', async () => {
    const page = await pageAvant({ rows: LIMIT, expired: [] });

    expect(page.cursorPagination.hasMore).toBe(false);
    expect(page.cursorPagination.nextCursor).toBe(idOf(1));
  });
});
