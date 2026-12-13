/**
 * #23781 — **L'ACCUSÉ REST D'ÉDITION PORTE LE FAIT « RIEN N'A PU ÊTRE ÉTABLI ».**
 *
 * #23587 a fermé le côté serveur : une résolution en échec n'établit plus rien
 * et `editedPayload` s'abstient de recopier `validatedMentions`, donc plus rien
 * n'efface le surlignage d'un message édité. **Mais l'abstention est
 * SILENCIEUSE** — l'auteur voit son édition partir, et rien ne lui dit que son
 * `@Alice Dupont` n'a atteint personne.
 *
 * `PUT /messages/:messageId` est le transport du WEB et d'iOS. Son jumeau
 * socket est gardé par `MessageHandlerEditedContract.test.ts` ; ici on garde la
 * même règle sur l'autre moitié du contrat, et sur la charge RÉELLE — la suite
 * passe par `app.inject()`, donc par la couche de sérialisation.
 *
 * ─── POURQUOI UN TÉMOIN DE *PORTE* EN PLUS DU TÉMOIN DE VALEUR ──────────────
 *
 * Cette route ne déclare **aucun bloc `response:`**. Le marqueur traverse donc
 * par une ABSENCE de déclaration, et non parce qu'un schéma l'autorise.
 *
 * **Et le témoin de porte n'est pas un filet plus LARGE sur le même défaut :
 * c'est un AUTRE filet, et c'est mesuré.** Sous un schéma MUET sur le marqueur,
 * les deux tombent — le témoin de valeur voit bien le champ supprimé. Sous un
 * schéma OUVERT (`additionalProperties: true`), le champ PASSE, les trois
 * témoins de valeur restent VERTS, et seul celui-ci rougit.
 *
 * C'est délibérément une sur-approximation : il rougit sur TOUT schéma qui ne
 * nomme pas le marqueur, **y compris celui qui le laisserait passer**. Sa
 * valeur n'est donc pas de prouver une fuite mais d'être le FIL DE
 * DÉCLENCHEMENT que la doctrine du dépôt appelle un « piège armé » (cycle 84) :
 * ce qui tient aujourd'hui tient par une absence de déclaration, et la première
 * personne qui donne un schéma à cette route doit DÉCIDER de ce champ, au lieu
 * de l'emporter sans le voir.
 *
 * Ce qu'il ne prouve pas est écrit : il ne lit que la déclaration littérale. Un
 * `$ref` vers un schéma partagé qui nommerait le marqueur le fera rougir pour
 * rien — et c'est le bon sens de l'erreur, puisque la réparation est de
 * regarder.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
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
  attachmentProtectionSelect: {},
  attachmentForwardPreviewSelect: {},
  MESSAGE_ATTACHMENT_ORDER: [],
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
  MessageStatusBodySchema: {},
  MessageStatusDetailsQuerySchema: {},
  AttachmentStatusBodySchema: {},
}));

jest.mock('../../../services/MessageReadStatusService', () => ({
  MessageReadStatusService: jest.fn().mockImplementation(() => ({})),
}));

const mockReconcileEditedLinks = jest.fn<any>(async (params: any) => ({
  processedContent: params.content,
  trackingLinks: [],
  reconciled: true,
}));
jest.mock('../../../services/messaging/messageLinks', () => ({
  reconcileEditedLinks: (...args: any[]) => mockReconcileEditedLinks(...args),
  mergeTrackingLinksIntoMetadata: (_existing: unknown, links: any[]) =>
    (links.length > 0 ? { trackingLinks: links } : null),
}));

const mockReconcileEditedMentions = jest.fn<any>();
jest.mock('../../../services/messaging/messageMentions', () => ({
  reconcileEditedMentions: (...args: any[]) => mockReconcileEditedMentions(...args),
}));

jest.mock('../../../socketio/emitMentionCreated', () => ({
  emitMentionCreated: jest.fn(),
}));

const mockBroadcastMessageMutation = jest.fn<any>().mockResolvedValue(undefined);
jest.mock('../../../socketio/broadcastMessageMutation', () => ({
  broadcastMessageMutation: (...args: any[]) => mockBroadcastMessageMutation(...args),
}));

jest.mock('../../../services/TrackingLinkService', () => ({
  TrackingLinkService: jest.fn().mockImplementation(() => ({
    processExplicitLinksInContent: jest.fn(),
  })),
}));

// ─── Import after mocks ───────────────────────────────────────────────────────

import messageRoutes from '../../../routes/messages';

// ─── Constants ────────────────────────────────────────────────────────────────

const USER_ID = 'user-abc123';
const MSG_ID = '507f1f77bcf86cd799439011';
const CONV_ID = '507f1f77bcf86cd799439022';
const PART_ID = '507f1f77bcf86cd799439033';

const authContext = {
  type: 'registered' as const,
  userId: USER_ID,
  hasFullAccess: true,
  isAuthenticated: true,
  registeredUser: { id: USER_ID, username: 'alice', role: 'USER' },
};

const existingMessage = {
  id: MSG_ID,
  conversationId: CONV_ID,
  senderId: PART_ID,
  content: 'salut @alice',
  originalLanguage: 'fr',
  isEdited: false,
  editedAt: null,
  deletedAt: null,
  translations: null,
  validatedMentions: ['alice'],
  sender: { id: PART_ID, userId: USER_ID, displayName: 'alice', avatar: null, user: { username: 'alice' } },
  conversation: { id: CONV_ID, participants: [{ userId: USER_ID }] },
  attachments: [],
};

const resolvedVerdict = {
  validatedUsernames: [] as string[],
  validatedUserIds: [] as string[],
  newlyMentionedUserIds: [] as string[],
  reconciled: true,
};

type RouteDeclaration = { readonly method: string; readonly url: string; readonly response: unknown };

const declarations: RouteDeclaration[] = [];

async function buildApp(): Promise<FastifyInstance> {
  declarations.length = 0;
  mockAuthMiddleware.mockImplementation(async (req: any) => { req.authContext = authContext; });

  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });

  app.addHook('onRoute', (routeOptions) => {
    const methods = Array.isArray(routeOptions.method) ? routeOptions.method : [routeOptions.method];
    for (const method of methods) {
      declarations.push({
        method,
        url: routeOptions.url,
        response: (routeOptions.schema as { response?: unknown } | undefined)?.response,
      });
    }
  });

  app.decorate('prisma', {
    message: {
      findFirst: jest.fn<any>().mockResolvedValue(existingMessage),
      update: jest.fn<any>().mockResolvedValue({}),
      updateMany: jest.fn<any>().mockResolvedValue({ count: 1 }),
      findUniqueOrThrow: jest.fn<any>().mockResolvedValue({
        ...existingMessage,
        content: 'salut @bob',
        isEdited: true,
        validatedMentions: ['alice'],
      }),
    },
    participant: {
      findFirst: jest.fn<any>().mockResolvedValue({ id: PART_ID, conversationId: CONV_ID }),
      findMany: jest.fn<any>().mockResolvedValue([{ userId: USER_ID }]),
    },
    user: { findUnique: jest.fn<any>().mockResolvedValue({ role: 'USER' }) },
    messageAttachment: { findFirst: jest.fn<any>().mockResolvedValue(null) },
    conversation: {
      update: jest.fn<any>().mockResolvedValue({}),
      updateMany: jest.fn<any>().mockResolvedValue({ count: 1 }),
    },
  });

  app.decorate('translationService', {
    retranslateMessageAsync: jest.fn<any>().mockResolvedValue(undefined),
  });

  const io = { to: jest.fn().mockReturnValue({ emit: jest.fn() }) };
  app.decorate('socketIOHandler', { getManager: () => ({ getIO: () => io }) });
  app.decorate('mentionService', { createMentions: jest.fn() });
  app.decorate('notificationService', { createMentionNotificationsBatch: jest.fn() });

  await messageRoutes(app);
  await app.ready();
  return app;
}

const edit = (app: FastifyInstance) =>
  app.inject({ method: 'PUT', url: '/messages/' + MSG_ID, payload: { content: 'salut @bob' } });

const servedData = (raw: string): Record<string, unknown> =>
  (JSON.parse(raw) as { data?: Record<string, unknown> }).data ?? {};

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('#23781 — PUT /messages/:messageId dit à l’auteur que rien n’a pu être établi', () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    jest.clearAllMocks();
    mockReconcileEditedLinks.mockImplementation(async (params: any) => ({
      processedContent: params.content,
      trackingLinks: [],
      reconciled: true,
    }));
    mockReconcileEditedMentions.mockResolvedValue(resolvedVerdict);
    app = await buildApp();
  });

  afterEach(async () => { await app.close(); });

  it('rien n’a pu être établi — la réponse SERVIE porte le marqueur', async () => {
    mockReconcileEditedMentions.mockResolvedValue({ ...resolvedVerdict, reconciled: false });

    const res = await edit(app);

    expect(res.statusCode).toBe(200);
    expect(servedData(res.body)).toMatchObject({ id: MSG_ID, mentionsUnresolved: true });
  });

  it('la résolution a ABOUTI — la réponse est exactement celle d’avant ce lot', async () => {
    const res = await edit(app);

    expect(res.statusCode).toBe(200);
    expect(Object.prototype.hasOwnProperty.call(servedData(res.body), 'mentionsUnresolved')).toBe(false);
  });

  it('le marqueur ne part QUE sur l’accusé : la diffusion `message:edited` ne le porte pas', async () => {
    mockReconcileEditedMentions.mockResolvedValue({ ...resolvedVerdict, reconciled: false });

    await edit(app);

    expect(mockBroadcastMessageMutation).toHaveBeenCalled();
    for (const [call] of mockBroadcastMessageMutation.mock.calls as Array<[{ payload: Record<string, unknown> }]>) {
      expect(Object.prototype.hasOwnProperty.call(call.payload, 'mentionsUnresolved')).toBe(false);
    }
  });

  /**
   * LE TÉMOIN DE PORTE. Il ne regarde pas une valeur : il regarde la
   * DÉCLARATION de la route, parce qu'un schéma de réponse qui ignore le
   * marqueur le supprimerait sans faire tomber un seul témoin de valeur.
   *
   * Deux états sont acceptables, et un seul est interdit : la route peut ne
   * déclarer AUCUNE réponse (l'état d'aujourd'hui, où le champ traverse), ou en
   * déclarer une qui NOMME `mentionsUnresolved`. Un schéma muet sur le marqueur
   * est le défaut que ce témoin existe pour attraper.
   */
  it('un schéma de réponse donné à cette route devra NOMMER le marqueur', async () => {
    const edits = declarations.filter((d) => d.method === 'PUT' && d.url === '/messages/:messageId');

    expect(edits).toHaveLength(1);

    const [{ response }] = edits;
    if (response === undefined) return;

    expect(JSON.stringify(response)).toContain('mentionsUnresolved');
  });
});
